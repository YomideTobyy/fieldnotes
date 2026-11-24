import { Controller, Get } from '@nestjs/common';
import { PlatformOwner } from '../auth/decorators.js';

// Test route for the platform-owner check.
@Controller('admin')
@PlatformOwner()
export class AdminController {
  @Get('ping')
  ping() {
    return { status: 'ok', message: 'pong' };
  }
}
