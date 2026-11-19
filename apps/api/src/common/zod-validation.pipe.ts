import {
  ArgumentMetadata,
  BadRequestException,
  PipeTransform,
} from '@nestjs/common';
import type { z } from 'zod';

/**
 * Validates a value (the request body, or a URL parameter) with a Zod schema and
 * returns the parsed result: trimmed/lower-cased fields, unknown keys removed.
 *
 * Usage: @Body(new ZodValidationPipe(loginSchema)) body: LoginInput
 *        @Param('id', new ZodValidationPipe(z.uuid())) id: string
 */
export class ZodValidationPipe<T extends z.ZodType>
  implements PipeTransform<unknown, z.output<T>>
{
  constructor(private readonly schema: T) {}

  transform(value: unknown, metadata?: ArgumentMetadata): z.output<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      // Only paths and messages: Zod issues never include the submitted values,
      // so passwords cannot leak into error responses.
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Validation failed',
        issues: result.error.issues.map((issue) => ({
          // For a URL parameter the issue has no path of its own: use its name.
          path: issue.path.length
            ? issue.path.map(String).join('.')
            : (metadata?.data ?? ''),
          message: issue.message,
        })),
      });
    }
    return result.data;
  }
}
