import { Body, Controller, Get, Header, Param, Put, Req, Res } from '@nestjs/common';
import type { IncomingMessage as Request, ServerResponse as Response } from 'node:http';
import {
  saveTranscriptSchema,
  type ParticipantDetail,
  type ParticipantSummary,
  type SaveTranscriptInput,
  type TranscriptView,
} from '@fieldnotes/shared';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, ProjectRoles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ParticipantsService, parseRange } from './participants.service.js';
import { writeZip } from './zip.js';

// A project's participants, their surveys and interviews, and the recordings
// (Phase 6). Members only (AccessGuard); research leads see everything, field
// workers what they collected themselves (ParticipantsService limits it).
@Controller('projects/:projectId')
@ProjectRoles('OWNER', 'COLLECTOR')
export class ParticipantsController {
  constructor(private readonly participants: ParticipantsService) {}

  @Get('participants')
  list(@CurrentMembership() membership: Membership): Promise<ParticipantSummary[]> {
    return this.participants.list(membership);
  }

  @Get('participants/:id')
  detail(@CurrentMembership() membership: Membership, @Param('id', uuidParam) id: string): Promise<ParticipantDetail> {
    return this.participants.detail(membership, id.toLowerCase());
  }

  /**
   * Saves (or, with empty text, removes) an interview's transcript. Research
   * leads, and the field worker who did the interview. 409 if someone saved
   * a newer version in between (see ParticipantsService.saveTranscript).
   */
  @Put('interviews/:id/transcript')
  async saveTranscript(
    @CurrentMembership() membership: Membership,
    @Param('id', uuidParam) id: string,
    @Body(new ZodValidationPipe(saveTranscriptSchema)) body: SaveTranscriptInput,
  ): Promise<{ transcript: TranscriptView | null }> {
    return { transcript: await this.participants.saveTranscript(membership, id.toLowerCase(), body) };
  }

  /** The transcript as a .txt file named for the interview ("DW-001_..._transcript.txt"). Never cached. */
  @Get('interviews/:id/transcript.txt')
  @Header('Cache-Control', 'no-store')
  async transcriptText(
    @CurrentMembership() membership: Membership,
    @Param('id', uuidParam) id: string,
    @Res() response: Response,
  ): Promise<void> {
    const { fileName, text } = await this.participants.transcriptFile(membership, id.toLowerCase());
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    // A byte-order mark, so Windows' Notepad shows any accents correctly.
    response.end('\uFEFF' + text.replace(/\n/g, '\r\n'));
  }

  /**
   * Every uploaded recording of one interview in a zip, each named for whose
   * it is and what it answers ("DW-001_2026-11-26_interview-1_Q2_take-1.m4a"),
   * for listening and transcribing on a computer. Never cached.
   */
  @Get('interviews/:id/recordings.zip')
  @Header('Cache-Control', 'no-store')
  async recordingsZip(
    @CurrentMembership() membership: Membership,
    @Param('id', uuidParam) id: string,
    @Res() response: Response,
  ): Promise<void> {
    const { fileName, files } = await this.participants.interviewRecordings(membership, id.toLowerCase());
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeZip(files, response);
    } catch {
      // Headers are already sent: the only way to say "this is broken" is to cut it off.
      response.destroy();
    }
  }

  /**
   * The audio. Supports Range requests, so a player can jump to any point.
   * Never cached by the browser: people's voices are personal data.
   */
  @Get('recordings/:id/audio')
  @Header('Cache-Control', 'no-store')
  async audio(
    @CurrentMembership() membership: Membership,
    @Param('id', uuidParam) id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.participants.recordingFile(membership, id.toLowerCase());
    const range = parseRange(request.headers.range, file.byteSize);
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('Accept-Ranges', 'bytes');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const { start, end } = range ?? { start: 0, end: file.byteSize - 1 };
    if (range) {
      response.statusCode = 206;
      response.setHeader('Content-Range', `bytes ${start}-${end}/${file.byteSize}`);
    }
    response.setHeader('Content-Length', String(end - start + 1));
    ParticipantsService.readRange(file.path, start, end).pipe(response);
  }
}
