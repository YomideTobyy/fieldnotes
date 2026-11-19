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
import { CurrentUser, Roles } from '../auth/decorators.js';
import { uuidParam, versionParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { FormsService } from './forms.service.js';

// Admin-only, enforced by the global RolesGuard for every route below.
@Controller('forms')
@Roles('ADMIN')
export class FormsController {
  constructor(private readonly forms: FormsService) {}

  /** Creates a form and its first version, an empty draft. */
  @Post()
  create(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(createFormSchema)) body: CreateFormInput,
  ): Promise<FormDetail> {
    return this.forms.create(body, user.id);
  }

  @Get()
  list(): Promise<FormSummary[]> {
    return this.forms.list();
  }

  @Get(':id')
  findOne(@Param('id', uuidParam) id: string): Promise<FormDetail> {
    return this.forms.findOne(id);
  }

  /** Replaces the definition of a draft version. 409 if the version is published. */
  @Put(':id/versions/:version')
  updateDraft(
    @Param('id', uuidParam) id: string,
    @Param('version', versionParam) version: number,
    @Body(new ZodValidationPipe(updateFormVersionSchema)) body: UpdateFormVersionInput,
  ): Promise<FormVersion> {
    return this.forms.updateDraft(id, version, body.schemaJson);
  }

  /** Starts a new draft, copied from the latest version. 409 if a draft exists. */
  @Post(':id/versions')
  createDraft(@Param('id', uuidParam) id: string): Promise<FormVersion> {
    return this.forms.createDraft(id);
  }

  /** Publishes (freezes) a draft. 422 if its definition is empty or invalid. */
  @Post(':id/versions/:version/publish')
  @HttpCode(HttpStatus.OK)
  publish(
    @Param('id', uuidParam) id: string,
    @Param('version', versionParam) version: number,
  ): Promise<FormVersion> {
    return this.forms.publish(id, version);
  }
}
