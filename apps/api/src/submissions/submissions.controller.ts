import { Controller, Get, Header, Param, Query, StreamableFile } from '@nestjs/common';
import {
  exportSubmissionsQuerySchema,
  listSubmissionsQuerySchema,
  type ExportSubmissionsQuery,
  type ListSubmissionsQuery,
  type SubmissionPage,
  type SubmissionView,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, ProjectRoles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SubmissionsService } from './submissions.service.js';

// A project's submissions. Research leads see them all; field workers see
// only their own (the service limits the query, whatever filters are sent).
@Controller('projects/:projectId/submissions')
@ProjectRoles('OWNER', 'COLLECTOR')
export class SubmissionsController {
  constructor(private readonly submissions: SubmissionsService) {}

  @Get()
  list(
    @CurrentMembership() membership: Membership,
    @Query(new ZodValidationPipe(listSubmissionsQuerySchema)) query: ListSubmissionsQuery,
  ): Promise<SubmissionPage> {
    return this.submissions.list(membership, query);
  }

  // Declared before ':id', so "export.csv" is not taken for a submission id.
  // no-store: the file holds personal data, so browsers must not cache it.
  @Get('export.csv')
  @Header('Cache-Control', 'no-store')
  @ProjectRoles('OWNER')
  async exportCsv(
    @CurrentMembership() membership: Membership,
    @Query(new ZodValidationPipe(exportSubmissionsQuerySchema)) query: ExportSubmissionsQuery,
  ): Promise<StreamableFile> {
    const { filename, stream } = await this.submissions.exportCsv(membership.projectId, query.formId.toLowerCase());
    return new StreamableFile(stream, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get(':id')
  findOne(@CurrentMembership() membership: Membership, @Param('id', uuidParam) id: string): Promise<SubmissionView> {
    return this.submissions.findOne(membership, id.toLowerCase());
  }
}
