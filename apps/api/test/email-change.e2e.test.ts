import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { emailChangeRecordEntrySchema, emailChangeStatusSchema } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { EmailChangeService } from '../src/email-change/email-change.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { JobQueues } from '../src/queues/job-queues.js';
import { addMember, createAccount, createProject, startApp, type TestAccount } from './helpers.js';

// Phase 10: changing your own email address. The worker makes and sends the
// link (see apps/worker/test/email-change.test.ts); here a test plays its part.
describe('email change (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const queued: [string, string][] = [];
  const resetEmails: string[] = [];
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount | string) => ({ Authorization: `Bearer ${typeof a === 'string' ? a : a.token}` });
  const password = 'test-password-123';
  const newAddress = () => `new-${randomUUID().slice(0, 8)}@example.com`;
  const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    vi.spyOn(app.get(JobQueues), 'addEmailChange').mockImplementation(async (id, email) => void queued.push([id, email]));
    vi.spyOn(app.get(JobQueues), 'addPasswordResetEmail').mockImplementation(async (userId) => void resetEmails.push(userId));
  });
  beforeEach(() => {
    app.get(RateLimiter).clear();
    app.get(EmailChangeService).emailEnabled = true;
    queued.length = 0;
    resetEmails.length = 0;
  });
  afterAll(async () => void (await app?.close()));

  const ask = (who: TestAccount | string, body: object) => api().post('/me/email-change').set(as(who)).send(body);
  const signIn = (email: string, pw = password) => api().post('/auth/login').send({ email, password: pw });
  const confirm = (token: string, currentPassword = password) => api().post('/auth/confirm-email').send({ token, currentPassword });
  const check = async (token: string) => (await api().post('/auth/confirm-email/check').send({ token }).expect(200)).body as { valid: boolean };
  const emailOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).email;

  /** Asks for a change and plays the worker: stores a token's hash and returns the token. */
  async function asked(who: TestAccount, newEmail = newAddress()) {
    await ask(who, { newEmail, currentPassword: password }).expect(202);
    const token = randomBytes(32).toString('base64url');
    await prisma.emailChange.updateMany({ where: { userId: who.id, usedAt: null }, data: { tokenHash: sha256(token) } });
    return { newEmail, token };
  }

  it('changes nothing until the link is used; then the new address signs in and other sign-ins end', async () => {
    const me = await createAccount(app, 'Me');
    const phone = (await signIn(me.email).expect(200)).body as { accessToken: string };
    const { newEmail, token } = await asked(me, ` ${newAddress().toUpperCase()} `);
    const address = newEmail.trim().toLowerCase();
    const row = await prisma.emailChange.findFirstOrThrow({ where: { userId: me.id } });
    // One job, with an id only: the worker sends the notice to the old address first, then the link.
    expect(queued).toEqual([[row.id, 'link']]);

    const pending = emailChangeStatusSchema.strict().parse((await api().get('/me/email-change').set(as(me)).expect(200)).body);
    expect(pending).toMatchObject({ available: true, pending: { newEmail: address } });
    expect((await api().get('/me').set(as(me)).expect(200)).body.email).toBe(me.email);
    await signIn(address).expect(401);

    expect(await check(token)).toMatchObject({ valid: true, newEmail: address });
    expect((await confirm(token).expect(200)).body).toEqual({
      email: address,
      signedOut: 1,
      platformOwner: false,
      undoUntil: expect.any(String),
      lockFrom: expect.any(String),
      lockToken: expect.stringMatching(/^[\w-]{43}$/),
    });

    await api().get('/me').set(as(phone.accessToken)).expect(401); // the other sign-in ended
    expect((await api().get('/me').set(as(me)).expect(200)).body.email).toBe(address); // the one that asked stays
    await signIn(me.email).expect(401);
    await signIn(address).expect(200);
    expect(queued.at(-1)).toEqual([row.id, 'changed']);

    // Once only.
    await confirm(token).expect(400);
    expect(await check(token)).toEqual({ valid: false });
  });

  it('needs the current password, to ask and to confirm', async () => {
    const me = await createAccount(app, 'Me');
    const wrong = await ask(me, { newEmail: newAddress(), currentPassword: 'not-it-123' }).expect(400);
    expect(wrong.body.issues).toEqual([{ path: 'currentPassword', message: 'That is not your current password.' }]);
    await ask(me, { newEmail: newAddress() }).expect(400);
    expect(queued).toEqual([]);
    expect(await prisma.emailChange.count({ where: { userId: me.id } })).toBe(0);

    // A stranger who received the link because the address was mistyped has no password.
    const { token } = await asked(me);
    await confirm(token, 'guess-guess-1').expect(400);
    await api().post('/auth/confirm-email').send({ token }).expect(400);
    expect(await emailOf(me.id)).toBe(me.email);
    // And can't guess for ever: the same allowance as "Change password".
    let status = 0;
    for (let i = 0; i < 12 && status !== 429; i += 1) status = (await confirm(token, 'guess-guess-1')).status;
    expect(status).toBe(429);
    await confirm(token).expect(429);
  });

  it('is only offered while the server can send email', async () => {
    const me = await createAccount(app, 'Me');
    app.get(EmailChangeService).emailEnabled = false;
    expect((await api().get('/me/email-change').set(as(me)).expect(200)).body).toEqual({ available: false, pending: null, undoUntil: null, lockFrom: null });
    expect((await ask(me, { newEmail: newAddress(), currentPassword: password }).expect(409)).body.message).toMatch(/can't be changed on this server/);
    expect(queued).toEqual([]);

    // A link sent before email was turned off waits: the old address couldn't be told.
    app.get(EmailChangeService).emailEnabled = true;
    const { token } = await asked(me);
    app.get(EmailChangeService).emailEnabled = false;
    await confirm(token).expect(409);
    expect(await emailOf(me.id)).toBe(me.email);
    app.get(EmailChangeService).emailEnabled = true;
    await confirm(token).expect(200);
  });

  it('refuses your own address and one that is in use, also if it is taken between asking and confirming', async () => {
    const me = await createAccount(app, 'Me');
    const other = await createAccount(app, 'Other');
    expect((await ask(me, { newEmail: me.email, currentPassword: password }).expect(400)).body.issues[0].path).toBe('newEmail');
    expect((await ask(me, { newEmail: other.email, currentPassword: password }).expect(400)).body.issues[0].message).toMatch(/already uses/);
    // Who has an account is not said to someone without the password.
    expect((await ask(me, { newEmail: other.email, currentPassword: 'not-it-123' }).expect(400)).body.issues[0].path).toBe('currentPassword');
    await ask(me, { newEmail: 'not-an-address', currentPassword: password }).expect(400);

    const { newEmail, token } = await asked(me);
    await createAccount(app, 'Quick one', newEmail);
    await confirm(token).expect(409);
    expect(await emailOf(me.id)).toBe(me.email);
  });

  it('a newer request, cancelling, a new password or a deactivation ends a waiting change', async () => {
    const me = await createAccount(app, 'Me');
    const first = await asked(me);
    const second = await asked(me);
    await confirm(first.token).expect(400);
    await api().delete('/me/email-change').set(as(me)).expect(204);
    await confirm(second.token).expect(400);

    const third = await asked(me);
    await api().post('/me/password').set(as(me)).send({ currentPassword: password, newPassword: 'brand-new-pass-1' }).expect(200);
    await confirm(third.token, 'brand-new-pass-1').expect(400);

    const gone = await createAccount(app, 'Gone');
    const fourth = await asked(gone);
    await prisma.user.update({ where: { id: gone.id }, data: { isActive: false } });
    await confirm(fourth.token).expect(400);
    expect(await check(fourth.token)).toEqual({ valid: false });

    // Through the real route, and then active again: the link stays dead.
    const platform = await createAccount(app, 'Platform');
    await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
    const back = await createAccount(app, 'Back');
    const sixth = await asked(back);
    await api().post(`/users/${back.id}/deactivate`).set(as(platform)).expect(200);
    await api().post(`/users/${back.id}/reactivate`).set(as(platform)).expect(200);
    await confirm(sixth.token).expect(400);
    expect(await prisma.emailChange.count({ where: { userId: back.id } })).toBe(0);

    const late = await createAccount(app, 'Late');
    const fifth = await asked(late);
    await prisma.emailChange.updateMany({ where: { userId: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await confirm(fifth.token).expect(400);
  });

  it("a password reset also ends a waiting change; a changed address ends reset links made before", async () => {
    const lead = await createAccount(app, 'Lead');
    const me = await createAccount(app, 'Me');
    const projectId = await createProject(app, lead, 'Study');
    await addMember(app, projectId, me.id, 'COLLECTOR');
    const link = async () =>
      (await api().post(`/projects/${projectId}/members/${me.id}/reset-link`).set(as(lead)).expect(201)).body.token as string;

    const waiting = await asked(me);
    await api().post('/auth/reset-password').send({ token: await link(), password: 'chosen-by-me-1' }).expect(204);
    await confirm(waiting.token, 'chosen-by-me-1').expect(400);

    // Whoever used a lead's link (perhaps the lead) can't also move the account
    // to another address straight away: its owner can still win it back by email.
    const again = (await signIn(me.email, 'chosen-by-me-1').expect(200)).body as { accessToken: string };
    const held = await ask(again.accessToken, { newEmail: newAddress(), currentPassword: 'chosen-by-me-1' }).expect(409);
    expect(held.body.message).toMatch(/less than 7 days ago/);

    // Links of every kind made before the address changed stop working.
    const other = await createAccount(app, 'Other');
    await addMember(app, projectId, other.id, 'COLLECTOR');
    const { token } = await asked(other);
    const old = (await api().post(`/projects/${projectId}/members/${other.id}/reset-link`).set(as(lead)).expect(201)).body.token as string;
    const emailed = randomBytes(32).toString('base64url');
    await prisma.passwordResetToken.create({
      data: { userId: other.id, tokenHash: sha256(emailed), method: 'EMAIL', expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await confirm(token).expect(200);
    for (const gone of [old, emailed]) {
      await api().post('/auth/reset-password').send({ token: gone, password: 'never-used-pass-1' }).expect(400);
    }
  });

  it('two accounts confirming the same new address at the same moment: one gets it, the other keeps its own', async () => {
    const [a, b] = [await createAccount(app, 'A'), await createAccount(app, 'B')];
    const wanted = newAddress();
    const [first, second] = [await asked(a, wanted), await asked(b, wanted)];
    const replies = await Promise.all([confirm(first.token), confirm(second.token)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect([await emailOf(a.id), await emailOf(b.id)].filter((email) => email === wanted)).toHaveLength(1);
  });

  it('an address never makes or unmakes a platform owner', async () => {
    const platform = await createAccount(app, 'Platform');
    await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
    const leaving = platform.email;
    await confirm((await asked(platform)).token).expect(200);
    // Locked a day later (it can't be sooner), so that the address is free again.
    const lockNextDay = async (who: TestAccount) => {
      await prisma.emailChange.updateMany({ where: { userId: who.id }, data: { undoEmailSentAt: new Date(Date.now() - 24 * 3_600_000) } });
      await api().post('/me/email-change/lock').set(as(who)).expect(200);
    };
    await lockNextDay(platform);
    const isOwner = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).isPlatformOwner;
    expect(await isOwner(platform.id)).toBe(true);
    // Someone else takes the address left behind: by signing up, and by changing to it.
    const stranger = await createAccount(app, 'Stranger', leaving);
    expect(await isOwner(stranger.id)).toBe(false);
    await confirm((await asked(stranger)).token).expect(200);
    await lockNextDay(stranger);
    const another = await createAccount(app, 'Another');
    await confirm((await asked(another, leaving)).token).expect(200);
    expect(await isOwner(another.id)).toBe(false);
  });

  it('limits how many changes one account can ask for, and how many links one address can be sent', async () => {
    const me = await createAccount(app, 'Me');
    for (let i = 0; i < 5; i += 1) await ask(me, { newEmail: newAddress(), currentPassword: password }).expect(202);
    await ask(me, { newEmail: newAddress(), currentPassword: password }).expect(429);
    const victim = newAddress();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const someone = await createAccount(app, 'Someone');
      statuses.push((await ask(someone, { newEmail: victim, currentPassword: password })).status);
    }
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
  });

  it('two confirmations at the same moment: one works', async () => {
    const me = await createAccount(app, 'Me');
    const { token } = await asked(me);
    const replies = await Promise.all([confirm(token), confirm(token)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('a link used by another request in the meantime does nothing', async () => {
    const me = await createAccount(app, 'Me');
    const { token } = await asked(me);
    let waiting!: Promise<request.Response>;
    await prisma.$transaction(async (tx) => {
      // Another confirmation has used the link but isn't finished: this one still sees it as unused.
      await tx.emailChange.updateMany({ where: { userId: me.id }, data: { usedAt: new Date() } });
      waiting = confirm(token).then((reply) => reply);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    });
    expect((await waiting).status).toBe(400);
    expect(await emailOf(me.id)).toBe(me.email);
  });

  it('there is no way to change anyone else: not for the platform owner either', async () => {
    const platform = await createAccount(app, 'Platform');
    await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
    const me = await createAccount(app, 'Me');
    await api().patch(`/users/${me.id}`).set(as(platform)).send({ name: 'Me', email: newAddress() }).expect(400);
    await ask(platform, { newEmail: newAddress(), currentPassword: password, userId: me.id }).expect(400);
    await api().post('/me/email-change').send({ newEmail: newAddress(), currentPassword: password }).expect(401);
    expect(await emailOf(me.id)).toBe(me.email);
    // Their own change says that the server's PLATFORM_OWNER_EMAIL should follow.
    const { token } = await asked(platform);
    expect((await confirm(token).expect(200)).body.platformOwner).toBe(true);
  });

  it('a failed queue leaves nothing behind (503)', async () => {
    const me = await createAccount(app, 'Me');
    vi.spyOn(app.get(JobQueues), 'addEmailChange').mockRejectedValueOnce(new Error('down'));
    await ask(me, { newEmail: newAddress(), currentPassword: password }).expect(503);
    expect(await prisma.emailChange.count({ where: { userId: me.id } })).toBe(0);
  });

  // The previous address can undo a change for 3 days, unless it is locked first.
  describe('undoing a change', () => {
    const check = async (token: string) => (await api().post('/auth/undo-email-change/check').send({ token }).expect(200)).body as { valid: boolean };
    const undo = (token: string) => api().post('/auth/undo-email-change').send({ token });
    const lockWith = (token: string) => api().post('/auth/confirm-email/lock').send({ token });
    const lockMine = (who: TestAccount | string) => api().post('/me/email-change/lock').set(as(who));
    const events = async (who: TestAccount | string) =>
      ((await api().get('/me/email-change/history').set(as(who)).expect(200)).body as unknown[]).map((e) => emailChangeRecordEntrySchema.strict().parse(e).event);

    /** Moves the change into the past, as if it had been made that much earlier. */
    async function makeOlder(who: TestAccount, ms: number) {
      const row = await prisma.emailChange.findFirstOrThrow({ where: { userId: who.id } });
      const earlier = (date: Date) => new Date(date.getTime() - ms);
      await prisma.emailChange.update({ where: { id: row.id }, data: { usedAt: earlier(row.usedAt!), undoExpiresAt: earlier(row.undoExpiresAt!), undoEmailSentAt: earlier(row.undoEmailSentAt!) } });
    }
    const A_DAY = 24 * 3_600_000;
    /** Changed, and the previous address told, 24 hours ago: it can be locked. */
    async function changedYesterday(name = 'Me') {
      const it = await changed(name);
      await makeOlder(it.me, A_DAY);
      return { ...it, undoUntil: new Date(Date.parse(it.undoUntil) - A_DAY).toISOString() };
    }
    /** Changes the address, and plays the worker again: an undo link for the previous one. */
    async function changed(name = 'Me') {
      const me = await createAccount(app, name);
      const { newEmail, token } = await asked(me);
      const { lockToken, undoUntil, lockFrom } = (await confirm(token).expect(200)).body as { lockToken: string; undoUntil: string; lockFrom: string };
      const undoToken = randomBytes(32).toString('base64url');
      await prisma.emailChange.updateMany({ where: { userId: me.id }, data: { undoTokenHash: sha256(undoToken), undoEmailSentAt: new Date() } });
      return { me, newEmail, lockToken, undoToken, undoUntil, lockFrom };
    }
    /** What "Forgot password?" does, with the worker's part played here. */
    async function resetByEmail(userId: string, newPassword: string) {
      const token = randomBytes(32).toString('base64url');
      await prisma.passwordResetToken.create({ data: { userId, tokenHash: sha256(token), method: 'EMAIL', expiresAt: new Date(Date.now() + 3_600_000) } });
      await api().post('/auth/reset-password').send({ token, password: newPassword }).expect(204);
    }

    it('gives the account back, whatever the thief did since: address, every sign-in, the password', async () => {
      const { me, newEmail, undoToken, undoUntil } = await changed();
      const days = (Date.parse(undoUntil) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(2.99);
      expect(days).toBeLessThanOrEqual(3);
      // The thief: a new password, another sign-in, a reset link of their own.
      await api().post('/me/password').set(as(me)).send({ currentPassword: password, newPassword: 'thiefs-password-1' }).expect(200);
      const second = (await signIn(newEmail, 'thiefs-password-1').expect(200)).body as { accessToken: string; refreshToken: string };
      const thiefsLink = randomBytes(32).toString('base64url');
      await prisma.passwordResetToken.create({
        data: { userId: me.id, tokenHash: sha256(thiefsLink), method: 'EMAIL', expiresAt: new Date(Date.now() + 3_600_000) },
      });

      expect(await check(undoToken)).toEqual({ valid: true, email: me.email, expiresAt: undoUntil });
      expect(await emailOf(me.id)).toBe(newEmail); // looking changes nothing
      expect((await undo(undoToken).expect(200)).body).toEqual({ email: me.email, resetEmailSent: true, platformOwner: false });

      expect(await emailOf(me.id)).toBe(me.email);
      await api().get('/me').set(as(me)).expect(401);
      await api().get('/me').set(as(second.accessToken)).expect(401);
      await api().post('/auth/refresh').send({ refreshToken: second.refreshToken }).expect(401);
      for (const email of [me.email, newEmail]) {
        for (const pw of [password, 'thiefs-password-1']) await signIn(email, pw).expect(401);
      }
      await api().post('/auth/reset-password').send({ token: thiefsLink, password: 'thiefs-password-2' }).expect(400);
      const change = await prisma.emailChange.findFirstOrThrow({ where: { userId: me.id } });
      expect(resetEmails).toEqual([me.id]);
      expect(queued.at(-1)).toEqual([change.id, 'undone']);

      await resetByEmail(me.id, 'mine-again-123');
      const back = (await signIn(me.email, 'mine-again-123').expect(200)).body as { accessToken: string };
      expect(await events(back.accessToken)).toEqual(['UNDONE', 'CHANGED']);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: me.id } })).mustResetByEmail).toBe(false);
    });

    it('works once; every link that does not work gets the same answer', async () => {
      const { me, undoToken } = await changed();
      const replies = await Promise.all([undo(undoToken), undo(undoToken)]);
      expect(replies.map((r) => r.status).sort()).toEqual([200, 400]);
      expect(resetEmails).toEqual([me.id]);

      const locked = await changedYesterday();
      await lockMine(locked.me).expect(200);
      const old = await changed();
      await prisma.emailChange.updateMany({ where: { userId: old.me.id }, data: { undoExpiresAt: new Date(Date.now() - 1000) } });
      const bad = [undoToken, locked.undoToken, old.undoToken, randomBytes(32).toString('base64url')];
      const answers = new Set<string>();
      for (const token of bad) {
        expect(await check(token)).toEqual({ valid: false });
        answers.add(JSON.stringify((await undo(token).expect(400)).body));
      }
      expect(answers.size).toBe(1);
      expect(await emailOf(locked.me.id)).toBe(locked.newEmail);
      expect(await emailOf(old.me.id)).toBe(old.newEmail);
    });

    it('an undo that another request finished in the meantime does nothing', async () => {
      const { me, newEmail, undoToken } = await changed();
      let waiting!: Promise<request.Response>;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${me.id}::uuid FOR UPDATE`;
        waiting = undo(undoToken).then((reply) => reply);
        await new Promise((resolve) => setTimeout(resolve, 1500)); // it has found the link, and waits for the account
        await tx.emailChange.updateMany({ where: { userId: me.id }, data: { lockedAt: new Date() } });
      });
      expect((await waiting).status).toBe(400);
      expect(await emailOf(me.id)).toBe(newEmail);
    });

    it('for the first 24 hours it cannot be locked, on either page, and the undo link keeps working', async () => {
      const { me, undoToken, lockToken, lockFrom, undoUntil } = await changed();
      expect(Date.parse(undoUntil) - Date.parse(lockFrom)).toBe(2 * A_DAY);
      const sentAt = (await prisma.emailChange.findFirstOrThrow({ where: { userId: me.id } })).undoEmailSentAt!;
      expect((await api().get('/me/email-change').set(as(me)).expect(200)).body).toMatchObject({
        undoUntil,
        lockFrom: new Date(sentAt.getTime() + A_DAY).toISOString(),
      });
      const refused = async () => {
        for (const reply of [await lockMine(me), await lockWith(lockToken)]) {
          expect(reply.status).toBe(409);
          expect(reply.body.message).toMatch(/can't be locked yet.*24 hours/);
        }
        expect(await check(undoToken)).toMatchObject({ valid: true });
      };
      await refused();
      await makeOlder(me, A_DAY - 60_000); // 23 hours and 59 minutes after the email
      await refused();
      expect(await events(me)).toEqual(['CHANGED']);
      expect(queued.filter(([, email]) => email === 'locked')).toEqual([]);
      // A stranger learns nothing new: an unknown token is still just refused.
      await lockWith(randomBytes(32).toString('base64url')).expect(400);
      await makeOlder(me, 60_000); // 24 hours
      await lockWith(lockToken).expect(204);
      expect(await check(undoToken)).toEqual({ valid: false });

      // And the undo itself, in that first day, after a thief tried to lock it.
      const b = await changed();
      await lockMine(b.me).expect(409);
      await undo(b.undoToken).expect(200);
      expect(await emailOf(b.me.id)).toBe(b.me.email);
      // Not locked: it can still be undone until the 3 days are over.
      const c = await changedYesterday();
      await makeOlder(c.me, 2 * A_DAY - 60_000);
      await undo(c.undoToken).expect(200);
    });

    it('the 24 hours start when the undo link is sent, not when the address changed', async () => {
      const { me, undoToken, lockToken } = await changedYesterday();
      const sent = (at: Date | null) => prisma.emailChange.updateMany({ where: { userId: me.id }, data: { undoEmailSentAt: at } });
      const refused = async () => {
        await lockMine(me).expect(409);
        await lockWith(lockToken).expect(409);
        expect(await check(undoToken)).toMatchObject({ valid: true });
      };
      // Email has been down since the change, a day ago: nothing to wait for yet.
      await sent(null);
      expect((await api().get('/me/email-change').set(as(me)).expect(200)).body).toMatchObject({ undoUntil: expect.any(String), lockFrom: null });
      await refused();
      // It works again, and the link has just gone out: a whole day from now.
      const now = new Date();
      await sent(now);
      expect((await api().get('/me/email-change').set(as(me)).expect(200)).body.lockFrom).toBe(new Date(now.getTime() + A_DAY).toISOString());
      await refused();
      await sent(new Date(Date.now() - A_DAY));
      await lockMine(me).expect(200);
    });

    it('"Lock this change now" closes it at once: on the Account page, and on the confirmation page', async () => {
      const a = await changedYesterday();
      expect((await api().get('/me/email-change').set(as(a.me)).expect(200)).body.undoUntil).toBe(a.undoUntil);
      expect((await lockMine(a.me).expect(200)).body.undoUntil).toBeNull();
      await undo(a.undoToken).expect(400);
      await lockMine(a.me).expect(409);
      // The previous address, promised 3 days, is told.
      const change = await prisma.emailChange.findFirstOrThrow({ where: { userId: a.me.id } });
      expect(queued.filter(([, email]) => email === 'locked')).toEqual([[change.id, 'locked']]);
      expect(await events(a.me)).toEqual(['LOCKED', 'CHANGED']);

      const b = await changedYesterday();
      await lockWith(randomBytes(32).toString('base64url')).expect(400);
      await lockWith(b.undoToken).expect(400); // the undo link can't lock, nor the lock undo
      await undo(b.lockToken).expect(400);
      await lockWith(b.lockToken).expect(204);
      await lockWith(b.lockToken).expect(400);
      await undo(b.undoToken).expect(400);
      expect(await emailOf(b.me.id)).toBe(b.newEmail);

      // Only your own change, and only signed in.
      const c = await changedYesterday();
      await lockMine(await createAccount(app, 'Other')).expect(409);
      await api().post('/me/email-change/lock').expect(401);
      expect(await check(c.undoToken)).toMatchObject({ valid: true });
      expect(await events(c.me)).toEqual(['CHANGED']);
    });

    it('a deactivated account cannot be locked from a page still open, also after it is active again; undoing still works', async () => {
      const platform = await createAccount(app, 'Platform');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      const { me, undoToken, lockToken } = await changedYesterday();
      // By hand first: the lock itself refuses, not only because the token is gone.
      await prisma.user.update({ where: { id: me.id }, data: { isActive: false } });
      await lockWith(lockToken).expect(400);
      await prisma.user.update({ where: { id: me.id }, data: { isActive: true } });
      await api().post(`/users/${me.id}/deactivate`).set(as(platform)).expect(200);
      await api().post(`/users/${me.id}/reactivate`).set(as(platform)).expect(200);
      await lockWith(lockToken).expect(400);
      await undo(undoToken).expect(200);
      expect(await emailOf(me.id)).toBe(me.email);
    });

    it("links a thief made as a research lead, for that lead's field workers, stop working too", async () => {
      const { me: lead, undoToken } = await changed('Lead');
      const worker = await createAccount(app, 'Worker');
      const projectId = await createProject(app, lead, 'Study');
      await addMember(app, projectId, worker.id, 'COLLECTOR');
      const made = (await api().post(`/projects/${projectId}/members/${worker.id}/reset-link`).set(as(lead)).expect(201)).body.token as string;
      await undo(undoToken).expect(200);
      await api().post('/auth/reset-password').send({ token: made, password: 'thief-was-here-1' }).expect(400);
      await signIn(worker.email).expect(200);
    });

    it('locking and undoing at the same moment: one of them happens, never both', async () => {
      for (let i = 0; i < 4; i += 1) {
        const { me, newEmail, undoToken, lockToken } = await changedYesterday();
        const [locked, undone] = await Promise.all([lockWith(lockToken), undo(undoToken)]);
        expect([locked.status, undone.status]).toEqual(undone.status === 200 ? [400, 200] : [204, 400]);
        expect(await emailOf(me.id)).toBe(undone.status === 200 ? me.email : newEmail);
      }
    });

    it('the previous address is kept meanwhile: nobody can block the undo by taking it', async () => {
      const { me, undoToken, lockToken } = await changed();
      const signUp = (email: string) => api().post('/auth/register').send({ email, password, name: 'Thief' });
      // The answer is the one for any address in use.
      expect((await signUp(me.email).expect(409)).body.message).toBe('A user with this email already exists');
      const thief = await createAccount(app, 'Thief');
      expect((await ask(thief, { newEmail: me.email, currentPassword: password }).expect(400)).body.issues[0].message).toMatch(/already uses/);
      // Nor with a link asked for earlier.
      const early = await asked(thief);
      await prisma.emailChange.updateMany({ where: { userId: thief.id }, data: { newEmail: me.email } });
      await confirm(early.token).expect(409);
      expect(await emailOf(thief.id)).toBe(thief.email);
      await undo(undoToken).expect(200);
      expect(await emailOf(me.id)).toBe(me.email);
      await lockWith(lockToken).expect(400);

      // Once locked, the address is free for anyone.
      const other = await changedYesterday();
      await lockMine(other.me).expect(200);
      await signUp(other.me.email).expect(201);
    });

    it('signing up with the address at the very moment it is given up is refused too', async () => {
      const me = await createAccount(app, 'Me');
      let waiting!: Promise<request.Response>;
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: me.id }, data: { email: newAddress() } });
        await tx.emailChange.create({
          data: {
            userId: me.id, oldEmail: me.email, newEmail: newAddress(), sessionId: randomUUID(),
            expiresAt: new Date(), usedAt: new Date(), undoExpiresAt: new Date(Date.now() + 60_000),
          },
        });
        waiting = api().post('/auth/register').send({ email: me.email, password, name: 'Quick one' }).then((reply) => reply);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      });
      expect((await waiting).status).toBe(409);
      expect(await prisma.user.count({ where: { email: me.email } })).toBe(0);
    });

    it('one change at a time: no second change can outrun the undo', async () => {
      const { me, undoToken } = await changed();
      const refused = await ask(me, { newEmail: newAddress(), currentPassword: password }).expect(409);
      expect(refused.body.message).toMatch(/Lock this change now/);
      // Going back to the previous address yourself: the same answer, not "someone else uses it".
      expect((await ask(me, { newEmail: me.email, currentPassword: password }).expect(409)).body.message).toMatch(/Lock this change now/);
      expect(await check(undoToken)).toMatchObject({ valid: true });
      await makeOlder(me, A_DAY);
      await lockMine(me).expect(200);
      await ask(me, { newEmail: newAddress(), currentPassword: password }).expect(202);
    });

    it("after an undo only a link sent by email sets a password, not a research lead's", async () => {
      const lead = await createAccount(app, 'Lead');
      const { me, undoToken } = await changed();
      const projectId = await createProject(app, lead, 'Study');
      await addMember(app, projectId, me.id, 'COLLECTOR');
      const leadLink = () => api().post(`/projects/${projectId}/members/${me.id}/reset-link`).set(as(lead));
      const before = (await leadLink().expect(201)).body.token as string;
      await undo(undoToken).expect(200);
      await api().post('/auth/reset-password').send({ token: before, password: 'by-the-lead-1' }).expect(400);
      expect((await leadLink().expect(403)).body.message).toMatch(/only be reset by email/);
      // Even one that got past that check.
      const planted = randomBytes(32).toString('base64url');
      await prisma.passwordResetToken.create({
        data: { userId: me.id, tokenHash: sha256(planted), method: 'LEAD_LINK', createdById: lead.id, projectId, expiresAt: new Date(Date.now() + 3_600_000) },
      });
      await api().post('/auth/reset-password').send({ token: planted, password: 'by-the-lead-1' }).expect(403);
      await resetByEmail(me.id, 'mine-again-123');
      await leadLink().expect(201); // and then everything is normal again
    });

    it('works for a deactivated account (it stays deactivated), and while email is off', async () => {
      const a = await changed();
      await prisma.user.update({ where: { id: a.me.id }, data: { isActive: false } });
      expect((await undo(a.undoToken).expect(200)).body).toMatchObject({ email: a.me.email, resetEmailSent: false });
      expect(await prisma.user.findUniqueOrThrow({ where: { id: a.me.id } })).toMatchObject({ email: a.me.email, isActive: false });

      const b = await changed();
      app.get(EmailChangeService).emailEnabled = false;
      expect((await undo(b.undoToken).expect(200)).body.resetEmailSent).toBe(false);
      expect(resetEmails).toEqual([]);

      // A queue that is down doesn't stop the undo either; "Forgot password?" sends another link.
      app.get(EmailChangeService).emailEnabled = true;
      const c = await changed();
      vi.spyOn(app.get(JobQueues), 'addPasswordResetEmail').mockRejectedValueOnce(new Error('down'));
      vi.spyOn(app.get(JobQueues), 'addEmailChange').mockRejectedValueOnce(new Error('down'));
      expect((await undo(c.undoToken).expect(200)).body.resetEmailSent).toBe(false);
      expect(await emailOf(c.me.id)).toBe(c.me.email);
    });

    it("the address only changes if the previous one can be told, with its undo link", async () => {
      const me = await createAccount(app, 'Me');
      const { newEmail, token } = await asked(me);
      vi.spyOn(app.get(JobQueues), 'addEmailChange').mockRejectedValueOnce(new Error('down'));
      await confirm(token).expect(503);
      expect(await emailOf(me.id)).toBe(me.email);
      expect(await events(me)).toEqual([]);
      await confirm(token).expect(200);
      expect(await emailOf(me.id)).toBe(newEmail);
    });

    it('tokens are stored as hashes only, the history cannot be changed, and attempts are limited', async () => {
      const { me, undoToken, lockToken } = await changed();
      const row = await prisma.emailChange.findFirstOrThrow({ where: { userId: me.id } });
      expect(row.lockTokenHash).toBe(sha256(lockToken));
      expect(JSON.stringify(row)).not.toContain(lockToken);
      expect(JSON.stringify((await api().get('/me/email-change').set(as(me)).expect(200)).body)).not.toContain(row.undoTokenHash);
      await expect(prisma.emailChangeRecord.deleteMany({ where: { userId: me.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.emailChangeRecord.updateMany({ where: { userId: me.id }, data: { event: 'LOCKED' } })).rejects.toThrow(/append-only/);

      const guess = () => randomBytes(32).toString('base64url');
      const until429 = async (call: () => Promise<number>, max: number) => {
        for (let i = 1; i <= max; i += 1) if ((await call()) === 429) return i;
        return null;
      };
      expect(await until429(async () => (await undo(guess())).status, 25)).toBe(21);
      await undo(undoToken).expect(429);
      expect(await until429(async () => (await lockWith(guess())).status, 25)).toBe(21);
      expect(await until429(async () => (await api().post('/auth/undo-email-change/check').send({ token: guess() })).status, 65)).toBe(61);
    });
  });
});
