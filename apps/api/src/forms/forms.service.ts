import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  checkVersionCompatibility,
  interviewGuideProblems,
  EMPTY_FORM_DEFINITION,
  formDefinitionSchema,
  type CreateFormInput,
  type FormDefinition,
  type FormDetail,
  type FormSummary,
  type FormVersion,
  type StoredFormDefinition,
} from '@fieldnotes/shared';
import { rethrowDatabaseRule } from '../common/database-errors.js';
import { Prisma } from '@fieldnotes/db';
import { PrismaService } from '../prisma/prisma.service.js';

type FormRow = Prisma.FormGetPayload<object>;
type VersionRow = Prisma.FormVersionGetPayload<object>;

@Injectable()
export class FormsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates the form and its first version: an empty draft. */
  async create(projectId: string, input: CreateFormInput, createdById: string): Promise<FormDetail> {
    const form = await this.prisma.form.create({
      data: {
        projectId,
        kind: input.kind,
        title: input.title,
        description: input.description,
        createdById,
        versions: { create: { version: 1, schemaJson: EMPTY_FORM_DEFINITION } },
      },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    return toFormDetail(form);
  }

  /** The project's forms, newest first. */
  async list(projectId: string): Promise<FormSummary[]> {
    const forms = await this.prisma.form.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { version: true, publishedAt: true },
        },
      },
    });
    return forms.map(({ versions: [latest], ...form }) => ({
      ...toFormFields(form),
      latestVersion: latest
        ? {
            version: latest.version,
            isPublished: latest.publishedAt !== null,
            publishedAt: latest.publishedAt?.toISOString() ?? null,
          }
        : null,
    }));
  }

  async findOne(projectId: string, id: string): Promise<FormDetail> {
    // By id AND project: a form of another project is "not found", even to
    // someone who guessed its id.
    const form = await this.prisma.form.findFirst({
      where: { id, projectId },
      include: { versions: { orderBy: { version: 'asc' } } },
    });
    if (!form) {
      throw formNotFound(id);
    }
    return toFormDetail(form);
  }

  /** Replaces a draft's definition. Published versions are frozen. */
  async updateDraft(
    projectId: string,
    formId: string,
    version: number,
    definition: FormDefinition,
  ): Promise<FormVersion> {
    return this.inFormTransaction(projectId, formId, async (tx) => {
      const existing = await findVersion(tx, formId, version);
      if (existing.publishedAt) {
        const draft = await tx.formVersion.findFirst({
          where: { formId, publishedAt: null },
          select: { version: true },
        });
        throw new ConflictException(
          `Version ${version} is published and can no longer be changed. ` +
            (draft
              ? `Edit the draft instead: PUT /projects/${projectId}/forms/${formId}/versions/${draft.version}.`
              : `Create a new draft with POST /projects/${projectId}/forms/${formId}/versions.`),
        );
      }
      const updated = await tx.formVersion.update({
        where: { id: existing.id },
        data: { schemaJson: definition },
      });
      return toFormVersion(updated);
    });
  }

  /** Starts a new draft from a copy of the latest version. One draft per form. */
  async createDraft(projectId: string, formId: string): Promise<FormVersion> {
    return this.inFormTransaction(projectId, formId, async (tx) => {
      const versions = await tx.formVersion.findMany({
        where: { formId },
        orderBy: { version: 'desc' },
      });
      const draft = versions.find((v) => v.publishedAt === null);
      if (draft) {
        throw new ConflictException(
          `This form already has a draft (version ${draft.version}). ` +
            'Edit or publish it before starting another one.',
        );
      }
      const latest = versions[0];
      const created = await tx.formVersion.create({
        data: {
          formId,
          version: (latest?.version ?? 0) + 1,
          schemaJson: (latest?.schemaJson ?? EMPTY_FORM_DEFINITION) as Prisma.InputJsonValue,
        },
      });
      return toFormVersion(created);
    });
  }

  /** Freezes a draft. Only a complete, valid definition can be published. */
  async publish(projectId: string, formId: string, version: number): Promise<FormVersion> {
    return this.inFormTransaction(projectId, formId, async (tx) => {
      const existing = await findVersion(tx, formId, version);
      if (existing.publishedAt) {
        throw new ConflictException(`Version ${version} is already published.`);
      }

      const check = formDefinitionSchema.safeParse(existing.schemaJson);
      const form = await tx.form.findUniqueOrThrow({ where: { id: formId }, select: { kind: true } });
      if (check.success && form.kind === 'INTERVIEW_GUIDE') {
        const problems = interviewGuideProblems(check.data);
        if (problems.length > 0) {
          throw cannotPublish(
            version,
            problems.map((p) => ({ path: `schemaJson.${p.path}`, message: p.message })),
          );
        }
      }
      if (!check.success) {
        throw cannotPublish(
          version,
          check.error.issues.map((issue) => ({
            path: ['schemaJson', ...issue.path].map(String).join('.'),
            message: issue.message,
          })),
        );
      }

      // Question ids must keep their meaning across versions (see version-compatibility.ts).
      const earlierVersions = await tx.formVersion.findMany({
        where: { formId, publishedAt: { not: null } },
        select: { version: true, schemaJson: true },
      });
      const conflicts = checkVersionCompatibility(
        earlierVersions.map((v) => ({
          version: v.version,
          // Every published definition passed this same validation when it was published.
          definition: v.schemaJson as FormDefinition,
        })),
        check.data,
      );
      if (conflicts.length > 0) {
        throw cannotPublish(
          version,
          conflicts.map((c) => ({ path: `schemaJson.${c.path}`, message: c.message })),
        );
      }

      // The database clock, not this server's: GET /sync/forms compares publishedAt
      // with a serverTime from the same clock, so API servers whose clocks
      // disagree cannot make phones miss a version.
      await tx.$executeRaw`
        UPDATE "FormVersion" SET "publishedAt" = clock_timestamp()
        WHERE "id" = ${existing.id}::uuid`;
      const published = await tx.formVersion.findUniqueOrThrow({ where: { id: existing.id } });
      return toFormVersion(published);
    });
  }

  /**
   * Runs `work` in a transaction that first locks the form's row. Every change
   * to a form's versions goes through here, so two requests for the same form
   * take turns instead of both passing a check like "no draft exists yet".
   * The form must belong to `projectId`: one of another project is "not found".
   */
  private async inFormTransaction<T>(
    projectId: string,
    formId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Form" WHERE "id" = ${formId}::uuid AND "projectId" = ${projectId}::uuid FOR UPDATE`;
        if (locked.length === 0) {
          throw formNotFound(formId);
        }
        return work(tx);
      });
    } catch (error) {
      rethrowDatabaseRule(error);
    }
  }
}

async function findVersion(
  tx: Prisma.TransactionClient,
  formId: string,
  version: number,
): Promise<VersionRow> {
  const found = await tx.formVersion.findUnique({
    where: { formId_version: { formId, version } },
  });
  if (!found) {
    throw new NotFoundException(`This form has no version ${version}.`);
  }
  return found;
}

function cannotPublish(version: number, issues: { path: string; message: string }[]) {
  return new UnprocessableEntityException({
    statusCode: 422,
    error: 'Unprocessable Entity',
    message: `Version ${version} cannot be published until its form definition is valid.`,
    issues,
  });
}

function formNotFound(id: string) {
  return new NotFoundException(`Form ${id} not found.`);
}

function toFormFields(form: FormRow) {
  return {
    id: form.id,
    kind: form.kind,
    title: form.title,
    description: form.description,
    createdById: form.createdById,
    createdAt: form.createdAt.toISOString(),
  };
}

function toFormVersion(version: VersionRow): FormVersion {
  return {
    id: version.id,
    version: version.version,
    // Written only by this service, from validated input or EMPTY_FORM_DEFINITION.
    schemaJson: version.schemaJson as StoredFormDefinition,
    publishedAt: version.publishedAt?.toISOString() ?? null,
    createdAt: version.createdAt.toISOString(),
  };
}

function toFormDetail(form: FormRow & { versions: VersionRow[] }): FormDetail {
  return { ...toFormFields(form), versions: form.versions.map(toFormVersion) };
}
