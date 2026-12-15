import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { findPlatformOwner, OwnerPasswordRefused, setOwnerPassword } from '../src/scripts/owner-password.js';
import { createAccount, startApp, type TestAccount } from './helpers.js';

// Phase 9e: scripts/reset-owner-password.sh (on the server) runs
// src/scripts/reset-owner-password.ts, which does this work.
describe('platform owner recovery script (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const login = (email: string, password: string) => api().post('/auth/login').send({ email, password });

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => app.get(RateLimiter).clear());

  afterAll(async () => {
    await app?.close();
  });

  async function platformOwner(): Promise<TestAccount> {
    const owner = await createAccount(app, 'Owner');
    await prisma.user.update({ where: { id: owner.id }, data: { isPlatformOwner: true } });
    return owner;
  }

  it('sets the new password, ends every sign-in, cancels waiting links, and is recorded', async () => {
    const owner = await platformOwner();
    const second = await login(owner.email, 'test-password-123').expect(200);
    await prisma.passwordResetToken.create({
      data: { userId: owner.id, tokenHash: 'a'.repeat(64), method: 'OWNER_LINK', expiresAt: new Date(Date.now() + 3_600_000) },
    });

    const found = await findPlatformOwner(prisma, `  ${owner.email.toUpperCase()} `);
    expect(found.id).toBe(owner.id);
    const ended = await setOwnerPassword(prisma, owner.id, 'a-brand-new-password-1');
    expect(ended).toBeGreaterThanOrEqual(2);

    await api().get('/me').set({ Authorization: `Bearer ${owner.token}` }).expect(401);
    await api().post('/auth/refresh').send({ refreshToken: second.body.refreshToken }).expect(401);
    await login(owner.email, 'test-password-123').expect(401);
    await login(owner.email, 'a-brand-new-password-1').expect(200);
    expect(await prisma.passwordResetToken.count({ where: { userId: owner.id, usedAt: null } })).toBe(0);
    const record = await prisma.passwordResetAudit.findMany({ where: { targetId: owner.id } });
    expect(record).toEqual([expect.objectContaining({ event: 'PASSWORD_CHANGED', method: 'OWNER_SCRIPT', actorId: null })]);
  });

  it('only for the platform owner, and only with a usable password', async () => {
    const someone = await createAccount(app, 'Someone');
    await expect(findPlatformOwner(prisma, someone.email)).rejects.toThrow(/not the platform owner/);
    await expect(findPlatformOwner(prisma, 'nobody-here@example.com')).rejects.toThrow(/not the platform owner/);
    await expect(findPlatformOwner(prisma, 'not an email')).rejects.toBeInstanceOf(OwnerPasswordRefused);
    // Even when called with another account's id directly.
    await expect(setOwnerPassword(prisma, someone.id, 'a-brand-new-password-1')).rejects.toThrow(/not the platform owner/);
    await login(someone.email, 'test-password-123').expect(200);

    const owner = await platformOwner();
    await expect(setOwnerPassword(prisma, owner.id, 'short')).rejects.toBeInstanceOf(OwnerPasswordRefused);
    await login(owner.email, 'test-password-123').expect(200);
    expect(await prisma.passwordResetAudit.count({ where: { targetId: { in: [someone.id, owner.id] } } })).toBe(0);
  });
});
