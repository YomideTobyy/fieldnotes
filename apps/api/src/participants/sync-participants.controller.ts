import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Req, UnsupportedMediaTypeException } from '@nestjs/common';
import type { IncomingMessage as Request } from 'node:http';
import {
  syncInterviewsRequestSchema,
  syncParticipantsRequestSchema,
  type PublicUser,
  type SyncParticipant,
} from '@fieldnotes/shared';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ParticipantsService, type SyncItemsResponse } from './participants.service.js';

// The phone's side of participants and interviews (Phase 6). Any signed-in
// user; what each call may touch is decided by their project memberships,
// inside ParticipantsService.
@Controller('sync')
export class SyncParticipantsController {
  constructor(private readonly participants: ParticipantsService) {}

  /** Participants added on the phone. 200 with one result per item, like submissions. */
  @Post('participants')
  @HttpCode(HttpStatus.OK)
  syncParticipants(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(syncParticipantsRequestSchema)) body: { participants: unknown[] },
  ): Promise<SyncItemsResponse> {
    return this.participants.syncParticipants(user.id, body.participants);
  }

  /** The participants this user added (e.g. for a phone that was reset). */
  @Get('participants')
  myParticipants(@CurrentUser() user: PublicUser): Promise<{ participants: SyncParticipant[] }> {
    return this.participants.myParticipants(user.id);
  }

  /** Finished interviews: entries, notes and recording details (files follow separately). */
  @Post('interviews')
  @HttpCode(HttpStatus.OK)
  syncInterviews(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(syncInterviewsRequestSchema)) body: { interviews: unknown[] },
  ): Promise<SyncItemsResponse> {
    return this.participants.syncInterviews(user.id, body.interviews);
  }

  /**
   * A recording's audio file: the raw bytes as the request body (any audio/*
   * or application/octet-stream type). 200 once the server has it.
   */
  @Put('recordings/:id')
  @HttpCode(HttpStatus.OK)
  receiveRecording(
    @CurrentUser() user: PublicUser,
    @Param('id', uuidParam) id: string,
    @Req() request: Request,
  ): Promise<{ id: string; uploaded: true }> {
    const type = z.string().safeParse(request.headers['content-type']).data ?? '';
    if (!/^(audio\/[a-z0-9.+-]+|application\/octet-stream)(;|$)/i.test(type)) {
      request.resume();
      throw new UnsupportedMediaTypeException('Send the audio file as the body, with an audio/... Content-Type.');
    }
    return this.participants.receiveRecording(user.id, id.toLowerCase(), request);
  }
}
