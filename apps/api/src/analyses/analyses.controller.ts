import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import {
  listAnalysesQuerySchema,
  redactionPreviewQuerySchema,
  requestAnalysisSchema,
  requestInterviewQuestionAnalysisSchema,
  stableIdSchema,
  themePreviewQuerySchema,
  type RequestInterviewQuestionAnalysisInput,
  type ThemePreview,
  type ThemePreviewQuery,
  type AnalysisView,
  type ListAnalysesQuery,
  type PublicUser,
  type RedactionPreview,
  type RedactionPreviewQuery,
  type RequestAnalysisInput,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, CurrentUser, ProjectRoles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AnalysesService } from './analyses.service.js';

const questionIdParam = new ZodValidationPipe(stableIdSchema);

// A project's AI analyses: its research leads only, like the submissions they are about.
@Controller('projects/:projectId')
@ProjectRoles('OWNER')
export class AnalysesController {
  constructor(private readonly analyses: AnalysesService) {}

  /**
   * Starts an AI theme analysis of one text question (the worker must be
   * running, with ANTHROPIC_API_KEY set). 202 with the new analysis, or 200
   * with the one already in progress. Poll GET /analyses/:id for the result.
   */
  @Post('forms/:formId/analyses')
  async request(
    @CurrentMembership() membership: Membership,
    @Param('formId', uuidParam) formId: string,
    @Body(new ZodValidationPipe(requestAnalysisSchema)) body: RequestAnalysisInput,
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<AnalysisView> {
    const { created, view } = await this.analyses.request(membership.projectId, formId.toLowerCase(), body.questionId, user.id);
    res.status(created ? 202 : 200);
    return view;
  }

  /** What an analysis would send, with personal details removed. Sends nothing. */
  @Get('forms/:formId/questions/:questionId/redaction-preview')
  preview(
    @CurrentMembership() membership: Membership,
    @Param('formId', uuidParam) formId: string,
    @Param('questionId', questionIdParam) questionId: string,
    @Query(new ZodValidationPipe(redactionPreviewQuerySchema)) query: RedactionPreviewQuery,
  ): Promise<RedactionPreview> {
    return this.analyses.preview(membership.projectId, formId.toLowerCase(), questionId, query.limit);
  }

  /**
   * Phase 7: starts an analysis of one interview-guide question across all its
   * interviews (the interviewers' notes and the transcripts). 202 new, 200 in progress.
   */
  @Post('analyses/interview-question')
  async requestInterviewQuestion(
    @CurrentMembership() membership: Membership,
    @Body(new ZodValidationPipe(requestInterviewQuestionAnalysisSchema)) body: RequestInterviewQuestionAnalysisInput,
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<AnalysisView> {
    const { created, view } = await this.analyses.requestInterviewQuestion(
      membership.projectId,
      body.formId.toLowerCase(),
      body.questionId,
      user.id,
    );
    res.status(created ? 202 : 200);
    return view;
  }

  /** Phase 7: starts an analysis of everything in the project, participant by participant. 202 new, 200 in progress. */
  @Post('analyses/project')
  async requestProject(
    @CurrentMembership() membership: Membership,
    @CurrentUser() user: PublicUser,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<AnalysisView> {
    const { created, view } = await this.analyses.requestProject(membership.projectId, user.id);
    res.status(created ? 202 : 200);
    return view;
  }

  /** What an interview-question analysis would send, personal details removed. Sends nothing. */
  @Get('forms/:formId/questions/:questionId/theme-preview')
  interviewQuestionPreview(
    @CurrentMembership() membership: Membership,
    @Param('formId', uuidParam) formId: string,
    @Param('questionId', questionIdParam) questionId: string,
    @Query(new ZodValidationPipe(themePreviewQuerySchema)) query: ThemePreviewQuery,
  ): Promise<ThemePreview> {
    return this.analyses.interviewQuestionPreview(membership.projectId, formId.toLowerCase(), questionId, query.limit);
  }

  /** What a whole-project analysis would send, personal details removed. Sends nothing. */
  @Get('theme-preview')
  projectPreview(
    @CurrentMembership() membership: Membership,
    @Query(new ZodValidationPipe(themePreviewQuerySchema)) query: ThemePreviewQuery,
  ): Promise<ThemePreview> {
    return this.analyses.projectPreview(membership.projectId, query.limit);
  }

  @Get('analyses')
  list(
    @CurrentMembership() membership: Membership,
    @Query(new ZodValidationPipe(listAnalysesQuerySchema)) query: ListAnalysesQuery,
  ): Promise<AnalysisView[]> {
    return this.analyses.list(membership.projectId, query);
  }

  @Get('analyses/:id')
  findOne(@CurrentMembership() membership: Membership, @Param('id', uuidParam) id: string): Promise<AnalysisView> {
    return this.analyses.findOne(membership.projectId, id.toLowerCase());
  }
}
