import { Controller, Get, Header, Param, Req, Res } from '@nestjs/common';
import type { IncomingMessage as Request, ServerResponse as Response } from 'node:http';
import type { ParticipantDetail, ParticipantSummary } from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, ProjectRoles } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ParticipantsService, parseRange } from './participants.service.js';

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
