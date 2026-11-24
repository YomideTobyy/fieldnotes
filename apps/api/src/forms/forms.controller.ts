import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  createFormSchema,
  updateFormVersionSchema,
  type CreateFormInput,
  type FormDetail,
  type FormSummary,
  type FormVersion,
  type PublicUser,
  type UpdateFormVersionInput,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, CurrentUser, ProjectRoles } from '../auth/decorators.js';
import { uuidParam, versionParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { FormsService } from './forms.service.js';

// A project's forms: its research leads only (AccessGuard checks membership of
// :projectId for every route below; the service limits every query to it).
@Controller('projects/:projectId/forms')
@ProjectRoles('OWNER')
export class FormsController {
  constructor(private readonly forms: FormsService) {}

  /** Creates a form and its first version, an empty draft. */
  @Post()
  create(
    @CurrentMembership() membership: Membership,
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(createFormSchema)) body: CreateFormInput,
  ): Promise<FormDetail> {
    return this.forms.create(membership.projectId, body, user.id);
  }

  @Get()
  list(@CurrentMembership() membership: Membership): Promise<FormSummary[]> {
    return this.forms.list(membership.projectId);
  }

  @Get(':id')
  findOne(@CurrentMembership() membership: Membership, @Param('id', uuidParam) id: string): Promise<FormDetail> {
    return this.forms.findOne(membership.projectId, id.toLowerCase());
  }

  /** Replaces the definition of a draft version. 409 if the version is published. */
  @Put(':id/versions/:version')
  updateDraft(
    @CurrentMembership() membership: Membership,
    @Param('id', uuidParam) id: string,
    @Param('version', versionParam) version: number,
    @Body(new ZodValidationPipe(updateFormVersionSchema)) body: UpdateFormVersionInput,
  ): Promise<FormVersion> {
    return this.forms.updateDraft(membership.projectId, id.toLowerCase(), version, body.schemaJson);
  }

  /** Starts a new draft, copied from the latest version. 409 if a draft exists. */
  @Post(':id/versions')
  createDraft(@CurrentMembership() membership: Membership, @Param('id', uuidParam) id: string): Promise<FormVersion> {
    return this.forms.createDraft(membership.projectId, id.toLowerCase());
  }

  /** Publishes (freezes) a draft. 422 if its definition is empty or invalid. */
  @Post(':id/versions/:version/publish')
  @HttpCode(HttpStatus.OK)
  publish(
    @CurrentMembership() membership: Membership,
    @Param('id', uuidParam) id: string,
    @Param('version', versionParam) version: number,
  ): Promise<FormVersion> {
    return this.forms.publish(membership.projectId, id.toLowerCase(), version);
  }
}
