import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/decorators.js';

// Test route for the role check. Real admin endpoints will live alongside it.
@Controller('admin')
@Roles('ADMIN')
export class AdminController {
  @Get('ping')
  ping() {
    return { status: 'ok', message: 'pong' };
  }
}
