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
import { CurrentUser, Roles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ExportsService } from './exports.service.js';

// Admin-only, like the submissions they contain.
@Controller()
@Roles('ADMIN')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  /**
   * Starts building a CSV of the form's submissions in the background.
   * 202 Accepted with the new export, or 200 with the one already in progress.
   * Poll GET /exports/:id until its status is SUCCEEDED, then download it.
   */
  @Post('forms/:formId/exports')
  async request(
    @Param('formId', uuidParam) formId: string,
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<ExportView> {
    const { created, view } = await this.exports.request(formId.toLowerCase(), user.id);
    res.status(created ? 202 : 200);
    return view;
  }

  @Get('exports')
  list(
    @Query(new ZodValidationPipe(listExportsQuerySchema)) query: ListExportsQuery,
  ): Promise<ExportView[]> {
    return this.exports.list(query);
  }

  @Get('exports/:id')
  findOne(@Param('id', uuidParam) id: string): Promise<ExportView> {
    return this.exports.findOne(id.toLowerCase());
  }

  /** The finished file. 409 while not ready (or failed), 410 once expired. */
  @Get('exports/:id/download')
  // The file holds personal data, so browsers must not cache it.
  @Header('Cache-Control', 'no-store')
  async download(@Param('id', uuidParam) id: string): Promise<StreamableFile> {
    const { path, view } = await this.exports.fileFor(id.toLowerCase());
    return new StreamableFile(createReadStream(path), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${view.fileName}"`,
      length: view.byteSize ?? undefined,
    });
  }
}
