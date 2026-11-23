import { Controller, Get, Header, Param, Query, StreamableFile } from '@nestjs/common';
import {
  exportSubmissionsQuerySchema,
  listSubmissionsQuerySchema,
  type ExportSubmissionsQuery,
  type ListSubmissionsQuery,
  type SubmissionPage,
  type SubmissionView,
} from '@fieldnotes/shared';
import { Roles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SubmissionsService } from './submissions.service.js';

@Controller('submissions')
@Roles('ADMIN')
export class SubmissionsController {
  constructor(private readonly submissions: SubmissionsService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(listSubmissionsQuerySchema)) query: ListSubmissionsQuery,
  ): Promise<SubmissionPage> {
    return this.submissions.list(query);
  }

  // Declared before ':id', so "export.csv" is not taken for a submission id.
  // no-store: the file holds personal data, so browsers must not cache it.
  @Get('export.csv')
  @Header('Cache-Control', 'no-store')
  async exportCsv(
    @Query(new ZodValidationPipe(exportSubmissionsQuerySchema)) query: ExportSubmissionsQuery,
  ): Promise<StreamableFile> {
    const { filename, stream } = await this.submissions.exportCsv(query.formId);
    return new StreamableFile(stream, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get(':id')
  findOne(@Param('id', uuidParam) id: string): Promise<SubmissionView> {
    return this.submissions.findOne(id.toLowerCase());
  }
}
