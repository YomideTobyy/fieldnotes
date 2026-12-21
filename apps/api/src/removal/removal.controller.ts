import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  eraseInputSchema,
  voidInputSchema,
  type EraseInput,
  type RemovalResult,
  type RemovedItems,
  type VoidInput,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { CurrentMembership, CurrentUser, ProjectRoles } from '../auth/decorators.js';
import type { PublicUser } from '@fieldnotes/shared';
import { uuidParam } from '../common/params.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { RemovalService } from './removal.service.js';

// Phase 11b: voiding, restoring and erasing a survey (/submissions/:id/...)
// or an interview (/interviews/:id/...). Research leads of the project only:
// a field worker gets 403; anyone outside the project (the platform owner
// included) gets 404, like every project route.
const voidBody = new ZodValidationPipe(voidInputSchema);
const eraseBody = new ZodValidationPipe(eraseInputSchema);

@Controller('projects/:projectId')
@ProjectRoles('OWNER')
export class RemovalController {
  constructor(private readonly removal: RemovalService) {}

  // Surveys (stored as submissions).
  @Post('submissions/:id/void')
  @HttpCode(HttpStatus.OK)
  voidSurvey(@CurrentMembership() m: Membership, @Param('id', uuidParam) id: string, @Body(voidBody) body: VoidInput): Promise<RemovalResult> {
    return this.removal.void(m, 'SURVEY', id.toLowerCase(), body.reason);
  }

  @Post('submissions/:id/restore')
  @HttpCode(HttpStatus.OK)
  restoreSurvey(@CurrentMembership() m: Membership, @Param('id', uuidParam) id: string): Promise<RemovalResult> {
    return this.removal.restore(m, 'SURVEY', id.toLowerCase());
  }

  @Post('submissions/:id/erase')
  @HttpCode(HttpStatus.OK)
  eraseSurvey(@CurrentMembership() m: Membership, @Param('id', uuidParam) id: string, @Body(eraseBody) body: EraseInput): Promise<RemovalResult> {
    return this.removal.erase(m, 'SURVEY', id.toLowerCase(), body);
  }

  // Recorded interviews.
  @Post('interviews/:id/void')
  @HttpCode(HttpStatus.OK)
  voidInterview(@CurrentMembership() m: Membership, @Param('id', uuidParam) id: string, @Body(voidBody) body: VoidInput): Promise<RemovalResult> {
    return this.removal.void(m, 'INTERVIEW', id.toLowerCase(), body.reason);
  }

  @Post('interviews/:id/restore')
  @HttpCode(HttpStatus.OK)
  restoreInterview(@CurrentMembership() m: Membership, @Param('id', uuidParam) id: string): Promise<RemovalResult> {
    return this.removal.restore(m, 'INTERVIEW', id.toLowerCase());
  }

  @Post('interviews/:id/erase')
  @HttpCode(HttpStatus.OK)
  eraseInterview(@CurrentMembership() m: Membership, @Param('id', uuidParam) id: string, @Body(eraseBody) body: EraseInput): Promise<RemovalResult> {
    return this.removal.erase(m, 'INTERVIEW', id.toLowerCase(), body);
  }
}

/** For phones: ids of sent work they should forget (see RemovalService.removedFor). */
@Controller('sync')
export class SyncRemovedController {
  constructor(private readonly removal: RemovalService) {}

  @Get('removed')
  removed(@CurrentUser() user: PublicUser): Promise<RemovedItems> {
    return this.removal.removedFor(user.id);
  }
}

