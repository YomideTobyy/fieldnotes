import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { tokenFromResetHash } from '@fieldnotes/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeMailError, type Mailer } from '../src/email/mailer.js';
import { validateWorkerEnv } from '../src/env.js';
import type { JobContext } from '../src/job-handler.js';
import { passwordResetEmailJob, testEmailJob } from '../src/jobs/email.js';
import { silentLogger } from '../src/logger.js';

// Phase 9d: "Forgot password?" emails. The worker makes the token itself (the
// job carries only an account id), stores only its hash, and emails the link.
describe('password recovery emails (worker)', () => {
  let db: PrismaClient;
  const sent: { to: string; subject: string; text: string }[] = [];
  const mailer: Mailer = { send: async (message) => void sent.push(message) };
  const context: JobContext = { jobId: 'direct', attempt: 1, maxAttempts: 3, signal: new AbortController().signal, log: silentLogger };
  const deps = () => ({ db, mailer, publicWebUrl: 'https://fieldnotes.example.org' });

  beforeAll(() => {
    db = new PrismaClient(prismaClientOptions(process.env.DATABASE_URL!));
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const account = (active = true) =>
    db.user.create({ data: { email: `reset-${randomUUID().slice(0, 8)}@example.com`, passwordHash: 'x', name: 'Eno', isActive: active } });

  it('emails a one-hour link; only the hash of its token is stored; the reset is recorded', async () => {
    const user = await account();
    sent.length = 0;
    const result = await passwordResetEmailJob(deps()).run({ userId: user.id }, context);
    expect(result).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(user.email);
    expect(sent[0]!.text).toContain('within 60 minutes');

    const link = sent[0]!.text.split('\n').find((line) => line.startsWith('https://fieldnotes.example.org/reset-password#token='))!;
    const token = tokenFromResetHash(new URL(link).hash)!;
    const stored = await db.passwordResetToken.findMany({ where: { userId: user.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(stored[0]!.method).toBe('EMAIL');
    const minutes = (stored[0]!.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60);

    const record = await db.passwordResetAudit.findMany({ where: { targetId: user.id } });
    expect(record).toEqual([expect.objectContaining({ event: 'LINK_CREATED', method: 'EMAIL', actorId: null })]);

    // A second request replaces the first link.
    await passwordResetEmailJob(deps()).run({ userId: user.id }, context);
    expect(await db.passwordResetToken.count({ where: { userId: user.id } })).toBe(1);
  });

  it('a new emailed link replaces an older emailed one, but not a link a person handed over', async () => {
    const user = await account();
    const handedOver = await db.passwordResetToken.create({
      data: { userId: user.id, tokenHash: createHash('sha256').update(randomUUID()).digest('hex'), method: 'LEAD_LINK', expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await passwordResetEmailJob(deps()).run({ userId: user.id }, context);
    await passwordResetEmailJob(deps()).run({ userId: user.id }, context);
    const waiting = await db.passwordResetToken.findMany({ where: { userId: user.id, usedAt: null }, select: { id: true, method: true } });
    expect(waiting.filter((t) => t.method === 'EMAIL')).toHaveLength(1);
    expect(waiting.map((t) => t.id)).toContain(handedOver.id);
  });

  it("the platform owner's \"Send reset email\" (Phase 9g): the link goes to the account's own address only", async () => {
    const owner = await db.user.create({
      data: { email: `owner-${randomUUID().slice(0, 8)}@example.com`, passwordHash: 'x', name: 'Owner', isPlatformOwner: true },
    });
    const user = await account();
    // An email the person asked for themselves is replaced; a lead's handed-over link stays.
    await passwordResetEmailJob(deps()).run({ userId: user.id }, context);
    const handedOver = await db.passwordResetToken.create({
      data: { userId: user.id, tokenHash: createHash('sha256').update(randomUUID()).digest('hex'), method: 'LEAD_LINK', expiresAt: new Date(Date.now() + 3_600_000) },
    });
    sent.length = 0;
    expect(await passwordResetEmailJob(deps()).run({ userId: user.id, requestedById: owner.id }, context)).toEqual({ sent: true });

    // Sent to the account's address, never to the owner's; it says who asked, and has no name in it
    // (the platform owner can rename accounts, so a name could carry their words: Phase 9g review).
    expect(sent.map((m) => m.to)).toEqual([user.email]);
    expect(sent[0]!.text).toContain('The platform owner of this FieldNotes server asked for this email');
    expect(sent[0]!.text).not.toContain('Eno');
    const waiting = await db.passwordResetToken.findMany({ where: { userId: user.id, usedAt: null }, select: { id: true, method: true, createdById: true } });
    expect(waiting.filter((t) => t.method === 'EMAIL')).toEqual([]);
    expect(waiting).toContainEqual({ id: handedOver.id, method: 'LEAD_LINK', createdById: null });
    expect(waiting).toContainEqual(expect.objectContaining({ method: 'OWNER_EMAIL', createdById: owner.id }));
    // The API records who asked; the worker adds no second record.
    const record = await db.passwordResetAudit.findMany({ where: { targetId: user.id }, select: { method: true } });
    expect(record).toEqual([{ method: 'EMAIL' }]);
  });

  it('sends nothing for a deactivated or missing account', async () => {
    const off = await account(false);
    sent.length = 0;
    expect(await passwordResetEmailJob(deps()).run({ userId: off.id }, context)).toEqual({ sent: false });
    expect(await passwordResetEmailJob(deps()).run({ userId: randomUUID() }, context)).toEqual({ sent: false });
    expect(sent).toEqual([]);
    expect(await db.passwordResetToken.count({ where: { userId: off.id } })).toBe(0);
  });

  // Phase 10 review: otherwise a working link could reach the address just left behind.
  it('an address that changes at the same moment: the link goes to the new one', async () => {
    const user = await account();
    const moved = `moved-${randomUUID().slice(0, 8)}@example.com`;
    sent.length = 0;
    let running!: Promise<unknown>;
    await db.$transaction(async (tx) => {
      // The change has the account's lock and isn't finished yet.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
      await tx.user.update({ where: { id: user.id }, data: { email: moved } });
      running = passwordResetEmailJob(deps()).run({ userId: user.id }, context);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
    });
    await running;
    expect(sent.map((m) => m.to)).toEqual([moved]);
  });

  it("a mail server's error is described without its text, which often repeats the address", () => {
    const refused = Object.assign(new Error('550 5.1.1 <someone@example.com> unknown'), { code: 'EENVELOPE', responseCode: 550, response: '550 <someone@example.com>' });
    expect(describeMailError(refused)).toMatch(/\(EENVELOPE, SMTP 550\)/);
    expect(describeMailError(refused)).not.toContain('someone');
    expect(describeMailError(new Error('someone@example.com'))).toMatch(/unknown reason/);
    expect(describeMailError(null)).toMatch(/unknown reason/);
  });

  it('a failed send is retried (the job throws), and the test email goes to the owner', async () => {
    const user = await account();
    const failing: Mailer = { send: async () => Promise.reject(new Error('SMTP said no')) };
    await expect(passwordResetEmailJob({ db, mailer: failing, publicWebUrl: 'https://x.example.org' }).run({ userId: user.id }, context)).rejects.toThrow(
      'SMTP said no',
    );
    sent.length = 0;
    expect(await testEmailJob(deps()).run({ userId: user.id }, context)).toEqual({ sent: true });
    expect(sent[0]).toMatchObject({ to: user.email, subject: 'FieldNotes test email' });
  });

  it('without email settings, the jobs refuse to run', async () => {
    const user = await account();
    await expect(testEmailJob({ db, mailer: null, publicWebUrl: null }).run({ userId: user.id }, context)).rejects.toThrow(/not configured/);
  });

  it('the worker refuses half an email setup at startup', () => {
    const base = { DATABASE_URL: process.env.DATABASE_URL, REDIS_URL: 'redis://127.0.0.1:6379' };
    expect(() => validateWorkerEnv({ ...base, SMTP_HOST: 'smtp.example.net' })).toThrow(/SMTP_PORT[\s\S]*PUBLIC_WEB_URL/);
    expect(validateWorkerEnv(base).email).toBeNull();
  });
});
