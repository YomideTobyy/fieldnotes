import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { emailChangeStatusSchema } from '@fieldnotes/shared';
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
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount | string) => ({ Authorization: `Bearer ${typeof a === 'string' ? a : a.token}` });
  const password = 'test-password-123';
  const newAddress = () => `new-${randomUUID().slice(0, 8)}@example.com`;
  const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    vi.spyOn(app.get(JobQueues), 'addEmailChange').mockImplementation(async (id, email) => void queued.push([id, email]));
  });
  beforeEach(() => {
    app.get(RateLimiter).clear();
    app.get(EmailChangeService).emailEnabled = true;
    queued.length = 0;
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
    expect((await confirm(token).expect(200)).body).toEqual({ email: address, signedOut: 1, platformOwner: false });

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
    expect((await api().get('/me/email-change').set(as(me)).expect(200)).body).toEqual({ available: false, pending: null });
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
    const isOwner = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).isPlatformOwner;
    expect(await isOwner(platform.id)).toBe(true);
    // Someone else takes the address left behind: by signing up, and by changing to it.
    const stranger = await createAccount(app, 'Stranger', leaving);
    expect(await isOwner(stranger.id)).toBe(false);
    await confirm((await asked(stranger)).token).expect(200);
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
});
