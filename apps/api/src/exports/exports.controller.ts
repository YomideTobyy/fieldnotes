import { createReadStream } from 'node:fs';
import {
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  listExportsQuerySchema,
  type ExportView,
  type ListExportsQuery,
  type PublicUser,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, CurrentUser, ProjectRoles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ExportsService } from './exports.service.js';

// A project's exports: its research leads only, like the submissions they contain.
@Controller('projects/:projectId')
@ProjectRoles('OWNER')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  /**
   * Starts building a CSV of the form's submissions in the background.
   * 202 Accepted with the new export, or 200 with the one already in progress.
   * Poll GET /exports/:id until its status is SUCCEEDED, then download it.
   */
  @Post('forms/:formId/exports')
  async request(
    @CurrentMembership() membership: Membership,
    @Param('formId', uuidParam) formId: string,
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<ExportView> {
    const { created, view } = await this.exports.request(membership.projectId, formId.toLowerCase(), user.id);
    res.status(created ? 202 : 200);
    return view;
  }

  @Get('exports')
  list(
    @CurrentMembership() membership: Membership,
    @Query(new ZodValidationPipe(listExportsQuerySchema)) query: ListExportsQuery,
  ): Promise<ExportView[]> {
    return this.exports.list(membership.projectId, query);
  }

  @Get('exports/:id')
  findOne(@CurrentMembership() membership: Membership, @Param('id', uuidParam) id: string): Promise<ExportView> {
    return this.exports.findOne(membership.projectId, id.toLowerCase());
  }

  /** The finished file. 409 while not ready (or failed), 410 once expired. */
  @Get('exports/:id/download')
  // The file holds personal data, so browsers must not cache it.
  @Header('Cache-Control', 'no-store')
  async download(@CurrentMembership() membership: Membership, @Param('id', uuidParam) id: string): Promise<StreamableFile> {
    const { path, view } = await this.exports.fileFor(membership.projectId, id.toLowerCase());
    return new StreamableFile(createReadStream(path), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${view.fileName}"`,
      length: view.byteSize ?? undefined,
    });
  }
}
