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
import { CurrentUser, Roles } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SyncService } from './sync.service.js';

// Used by the mobile app. Enumerators collect data; admins may too (e.g. for testing a form).
@Controller('sync')
@Roles('ENUMERATOR', 'ADMIN')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  /** Published form versions the phone does not have yet. */
  @Get('forms')
  forms(
    @Query(new ZodValidationPipe(syncFormsQuerySchema)) query: SyncFormsQuery,
  ): Promise<SyncFormsResponse> {
    return this.sync.publishedVersionsSince(query.since);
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
