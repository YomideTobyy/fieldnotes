import { randomBytes } from 'node:crypto';
import { Injectable, OnModuleInit } from '@nestjs/common';
import * as argon2 from 'argon2';

@Injectable()
export class PasswordService implements OnModuleInit {
  // A hash of a random value nobody knows. Login checks against it when the email
  // does not exist, so "unknown email" takes as long as "wrong password".
  private dummyHash = '';

  async onModuleInit() {
    this.dummyHash = await this.hash(randomBytes(32).toString('hex'));
  }

  /** argon2id with the library defaults (64 MiB memory, 3 passes, 4 lanes). */
  hash(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      // A malformed stored hash is treated as "does not match".
      return false;
    }
  }

  /** Spends the same time as verify(), then always returns false. */
  async verifyAgainstDummy(password: string): Promise<false> {
    await this.verify(this.dummyHash, password);
    return false;
  }
}
