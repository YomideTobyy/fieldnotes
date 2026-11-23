import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import {
  listAnalysesQuerySchema,
  redactionPreviewQuerySchema,
  requestAnalysisSchema,
  stableIdSchema,
  type AnalysisView,
  type ListAnalysesQuery,
  type PublicUser,
  type RedactionPreview,
  type RedactionPreviewQuery,
  type RequestAnalysisInput,
} from '@fieldnotes/shared';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AnalysesService } from './analyses.service.js';

const questionIdParam = new ZodValidationPipe(stableIdSchema);

// Admin-only, like the submissions they are about.
@Controller()
@Roles('ADMIN')
export class AnalysesController {
  constructor(private readonly analyses: AnalysesService) {}

  /**
   * Starts an AI theme analysis of one text question (the worker must be
   * running, with ANTHROPIC_API_KEY set). 202 with the new analysis, or 200
   * with the one already in progress. Poll GET /analyses/:id for the result.
   */
  @Post('forms/:formId/analyses')
  async request(
    @Param('formId', uuidParam) formId: string,
    @Body(new ZodValidationPipe(requestAnalysisSchema)) body: RequestAnalysisInput,
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<AnalysisView> {
    const { created, view } = await this.analyses.request(formId.toLowerCase(), body.questionId, user.id);
    res.status(created ? 202 : 200);
    return view;
  }

  /** What an analysis would send, with personal details removed. Sends nothing. */
  @Get('forms/:formId/questions/:questionId/redaction-preview')
  preview(
    @Param('formId', uuidParam) formId: string,
    @Param('questionId', questionIdParam) questionId: string,
    @Query(new ZodValidationPipe(redactionPreviewQuerySchema)) query: RedactionPreviewQuery,
  ): Promise<RedactionPreview> {
    return this.analyses.preview(formId.toLowerCase(), questionId, query.limit);
  }

  @Get('analyses')
  list(
    @Query(new ZodValidationPipe(listAnalysesQuerySchema)) query: ListAnalysesQuery,
  ): Promise<AnalysisView[]> {
    return this.analyses.list(query);
  }

  @Get('analyses/:id')
  findOne(@Param('id', uuidParam) id: string): Promise<AnalysisView> {
    return this.analyses.findOne(id.toLowerCase());
  }
}
