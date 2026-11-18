import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

/**
 * Invalid JSON makes Express's body parser throw a SyntaxError, which Nest turns
 * into a 400 whose message quotes part of the raw body (possibly a password).
 * Replace that message with a fixed one; pass every other 400 through unchanged.
 */
@Catch(BadRequestException)
export class MalformedJsonFilter implements ExceptionFilter {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: BadRequestException, host: ArgumentsHost) {
    const body =
      exception.cause instanceof SyntaxError
        ? {
            statusCode: 400,
            error: 'Bad Request',
            message: 'Malformed JSON body',
          }
        : exception.getResponse();
    const response = host.switchToHttp().getResponse<unknown>();
    this.adapterHost.httpAdapter.reply(response, body, 400);
  }
}
