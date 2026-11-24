import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import {
  syncFormsQuerySchema,
  syncSubmissionsRequestSchema,
  type PublicUser,
  type SyncFormsQuery,
  type SyncFormsResponse,
  type SyncSubmissionsRequest,
  type SyncSubmissionsResponse,
} from '@fieldnotes/shared';
import { CurrentUser } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SyncService } from './sync.service.js';

// Used by the mobile app, by any signed-in user. What each call can reach is
// decided by the user's project memberships (field workers and research leads
// both collect), checked inside SyncService.
@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  /** Published form versions of the user's projects that the phone does not have yet. */
  @Get('forms')
  forms(
    @CurrentUser() user: PublicUser,
    @Query(new ZodValidationPipe(syncFormsQuerySchema)) query: SyncFormsQuery,
  ): Promise<SyncFormsResponse> {
    return this.sync.publishedVersionsSince(user.id, query.since);
  }

  /**
   * Uploads a batch of submissions. Always 200 with one result per item (even if
   * every item is rejected); 400 only if the batch itself is malformed or too big.
   */
  @Post('submissions')
  @HttpCode(HttpStatus.OK)
  submit(
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(syncSubmissionsRequestSchema)) body: SyncSubmissionsRequest,
  ): Promise<SyncSubmissionsResponse> {
    return this.sync.submit(user.id, body.submissions);
  }
}
