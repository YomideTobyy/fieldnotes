import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { tokenFromResetHash } from '@fieldnotes/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Mailer } from '../src/email/mailer.js';
import type { JobContext } from '../src/job-handler.js';
import { emailChangeJob } from '../src/jobs/email.js';
import { expireExportsJob } from '../src/jobs/expire-exports.js';
import { silentLogger } from '../src/logger.js';

// Phase 10: the emails of an email change. The link goes to the new address
// only, the notices to the old one only, and only a hash of the token is kept.
describe('email change emails (worker)', () => {
  let db: PrismaClient;
  const sent: { to: string; subject: string; text: string }[] = [];
  const mailer: Mailer = { send: async (message) => void sent.push(message) };
  const context: JobContext = { jobId: 'direct', attempt: 1, maxAttempts: 3, signal: new AbortController().signal, log: silentLogger };
  const job = () => emailChangeJob({ db, mailer, publicWebUrl: 'https://fieldnotes.example.org' });

  beforeAll(() => void (db = new PrismaClient(prismaClientOptions(process.env.DATABASE_URL!))));
  beforeEach(() => void (sent.length = 0));
  afterAll(async () => void (await db?.$disconnect()));

  async function change(over: { usedAt?: Date; expiresAt?: Date; undoExpiresAt?: Date; lockedAt?: Date; undoneAt?: Date } = {}, isActive = true) {
    const id = randomUUID().slice(0, 8);
    const user = await db.user.create({ data: { email: `old-${id}@example.com`, passwordHash: 'x', name: 'Planted name', isActive } });
    return db.emailChange.create({
      data: {
        userId: user.id,
        oldEmail: user.email,
        newEmail: `new-${id}@example.com`,
        sessionId: randomUUID(),
        expiresAt: new Date(Date.now() + 3_600_000),
        ...over,
      },
    });
  }

  it('sends the link to the new address, storing only a hash of its token', async () => {
    const row = await change();
    expect(await job().run({ changeId: row.id, email: 'link' }, context)).toEqual({ sent: true });
    // The notice to the old address goes first.
    expect(sent.map((m) => m.to)).toEqual([row.oldEmail, row.newEmail]);
    const [notice, confirm] = sent;
    expect(notice!.text).not.toContain('token=');
    const link = confirm!.text.split('\n').find((line) => line.startsWith('https://fieldnotes.example.org/confirm-email#token='))!;
    const token = tokenFromResetHash(new URL(link).hash)!;
    const stored = await db.emailChange.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(token);
    // Nothing about the account: the address may have been mistyped.
    expect(confirm!.text).not.toContain(row.oldEmail);
    expect(confirm!.text).not.toContain('Planted name');
  });

  it('no link goes out until the mail server has taken the notice; a retry does not repeat the notice', async () => {
    const row = await change();
    let down: string | null = row.oldEmail;
    const flaky: Mailer = {
      send: async (message) => {
        if (message.to === down) throw new Error('not now');
        sent.push(message);
      },
    };
    const run = () => emailChangeJob({ db, mailer: flaky, publicWebUrl: 'https://fieldnotes.example.org' }).run({ changeId: row.id, email: 'link' }, context);
    await expect(run()).rejects.toThrow('not now');
    expect(sent).toEqual([]);
    expect((await db.emailChange.findUniqueOrThrow({ where: { id: row.id } })).tokenHash).toBeNull();
    down = row.newEmail;
    await expect(run()).rejects.toThrow('not now');
    down = null;
    expect(await run()).toEqual({ sent: true });
    expect(sent.map((m) => m.to)).toEqual([row.oldEmail, row.newEmail]);
  });

  it('sends the notices to the old address, without the link or the new address', async () => {
    const row = await change();
    await job().run({ changeId: row.id, email: 'link' }, context);
    sent.splice(1); // the notice; the link's email is checked above
    // "Changed" only after it really changed.
    expect(await job().run({ changeId: row.id, email: 'changed' }, context)).toEqual({ sent: false });
    await db.emailChange.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    await job().run({ changeId: row.id, email: 'changed' }, context);
    expect(sent.map((m) => m.to)).toEqual([row.oldEmail, row.oldEmail]);
    expect(sent.map((m) => m.subject)).toEqual([
      'Someone asked to change your FieldNotes email address',
      'Your FieldNotes email address was changed',
    ]);
    for (const message of sent) {
      expect(message.text).not.toContain(row.newEmail);
      expect(message.text).not.toContain('confirm-email');
      expect(message.text).not.toContain('Planted name');
    }
  });

  const undoLinkIn = (text: string) => text.split('\n').find((line) => line.startsWith('https://fieldnotes.example.org/undo-email-change#token=')) ?? null;
  const inThreeDays = () => new Date(Date.now() + 3 * 86_400_000);

  it('"it was changed" carries a link that undoes it, stored only as a hash; a retry sends a new one, but never after one was sent', async () => {
    const row = await change({ usedAt: new Date('2099-12-16T10:00:00Z'), undoExpiresAt: new Date('2099-12-19T10:00:00Z') });
    const sentAfter = Date.now();
    const down: Mailer = { send: async () => Promise.reject(new Error('not now')) };
    await expect(emailChangeJob({ db, mailer: down, publicWebUrl: 'https://fieldnotes.example.org' }).run({ changeId: row.id, email: 'changed' }, context)).rejects.toThrow('not now');
    const failed = await db.emailChange.findUniqueOrThrow({ where: { id: row.id } });
    expect(failed.undoEmailSentAt).toBeNull();
    expect(await job().run({ changeId: row.id, email: 'changed' }, context)).toEqual({ sent: true });
    expect(sent.map((m) => m.to)).toEqual([row.oldEmail]);
    // Said first and plainly, before the link.
    const text = sent[0]!.text;
    expect(text.indexOf('If this was you, ignore this email and the link below')).toBeGreaterThan(0);
    expect(text.indexOf('If this was you, ignore')).toBeLessThan(text.indexOf('#token='));
    expect(text).toContain("If this wasn't you, use the link below within 3 days.");
    expect(text.indexOf("If this wasn't you, use the link")).toBeLessThan(text.indexOf('#token='));
    expect(text).toContain('until 19 December 2099 at 10:00 (UTC)');
    // When the link could be switched off: 24 hours after this email, not after the change.
    const lockFrom = new Date(/from (.+) at (\d\d:\d\d) \(UTC\), whoever is signed in/.exec(text)!.slice(1).join(' ') + ' UTC').getTime();
    expect(Math.abs(lockFrom - (sentAfter + 24 * 3_600_000))).toBeLessThan(120_000);
    expect(text).not.toContain(row.newEmail);
    expect(text).not.toContain('Planted name');
    const hashOf = (link: string) => createHash('sha256').update(tokenFromResetHash(new URL(link).hash)!).digest('hex');
    const first = undoLinkIn(text)!;
    const stored = await db.emailChange.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.undoTokenHash).toBe(hashOf(first));
    expect(JSON.stringify(stored)).not.toContain(tokenFromResetHash(new URL(first).hash)!);

    expect(stored.undoTokenHash).not.toBe(failed.undoTokenHash);
    // The same job twice: the link already in the mailbox must keep working.
    expect(await job().run({ changeId: row.id, email: 'changed' }, context)).toEqual({ sent: false });
    expect((await db.emailChange.findUniqueOrThrow({ where: { id: row.id } })).undoTokenHash).toBe(hashOf(first));
  });

  it('two runs at once: an email whose link was replaced while it was being sent does not count as sent', async () => {
    const row = await change({ usedAt: new Date(), undoExpiresAt: inThreeDays() });
    const run = (m: Mailer) => emailChangeJob({ db, mailer: m, publicWebUrl: 'https://fieldnotes.example.org' }).run({ changeId: row.id, email: 'changed' }, context);
    const failing: Mailer = { send: async () => Promise.reject(new Error('not now')) };
    const overlapped: Mailer = {
      send: async (message) => {
        await expect(run(failing)).rejects.toThrow('not now'); // a second run makes a new link, and fails
        sent.push(message);
      },
    };
    await run(overlapped);
    const sentAt = async () => (await db.emailChange.findUniqueOrThrow({ where: { id: row.id } })).undoEmailSentAt;
    expect(await sentAt()).toBeNull();
    // So the second run's retry still sends a link that works.
    expect(await job().run({ changeId: row.id, email: 'changed' }, context)).toEqual({ sent: true });
    expect(await sentAt()).not.toBeNull();
    const token = tokenFromResetHash(new URL(undoLinkIn(sent.at(-1)!.text)!).hash)!;
    expect((await db.emailChange.findUniqueOrThrow({ where: { id: row.id } })).undoTokenHash).toBe(createHash('sha256').update(token).digest('hex'));
  });

  it('an email that goes out late says how long is really left, and says nothing of a lock that can no longer happen', async () => {
    const until = new Date(Date.now() + 2 * 3_600_000);
    const row = await change({ usedAt: new Date(until.getTime() - 3 * 86_400_000), undoExpiresAt: until });
    expect(await job().run({ changeId: row.id, email: 'changed' }, context)).toEqual({ sent: true });
    const { text } = sent[0]!;
    expect(undoLinkIn(text)).not.toBeNull();
    expect(text).not.toContain('within 3 days');
    expect(text).toMatch(/If this wasn't you, use the link below before .* \(UTC\)\. Don't wait\.\n/);
    expect(text).not.toContain('Lock this change now');
    expect(text).not.toContain('switch');
  });

  it('a change already locked, or too old, is still told, without a link; an undone one is not', async () => {
    const locked = await change({ usedAt: new Date(), undoExpiresAt: inThreeDays(), lockedAt: new Date() });
    const old = await change({ usedAt: new Date(), undoExpiresAt: new Date(Date.now() - 1000) });
    for (const { id } of [locked, old]) {
      await job().run({ changeId: id, email: 'changed' }, context);
      expect((await db.emailChange.findUniqueOrThrow({ where: { id } })).undoTokenHash).toBeNull();
    }
    expect(sent.map((m) => m.to)).toEqual([locked.oldEmail, old.oldEmail]);
    for (const { text } of sent) {
      expect(undoLinkIn(text)).toBeNull();
      expect(text).toContain("can't be undone with a link");
    }
    const undone = await change({ usedAt: new Date(), undoExpiresAt: inThreeDays(), undoneAt: new Date() });
    expect(await job().run({ changeId: undone.id, email: 'changed' }, context)).toEqual({ sent: false });
  });

  it('"it was locked" goes to the old address, only after a lock', async () => {
    const row = await change({ usedAt: new Date(), undoExpiresAt: inThreeDays() });
    expect(await job().run({ changeId: row.id, email: 'locked' }, context)).toEqual({ sent: false });
    await db.emailChange.update({ where: { id: row.id }, data: { lockedAt: new Date() } });
    expect(await job().run({ changeId: row.id, email: 'locked' }, context)).toEqual({ sent: true });
    expect(sent.map((m) => m.to)).toEqual([row.oldEmail]);
    expect(sent[0]!.text).not.toContain(row.newEmail);
    expect(sent[0]!.text).not.toContain('https://');
  });

  it('the hourly housekeeping sends an undo link that never went out, once', async () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
    await db.emailChange.deleteMany({});
    const lost = await change({ usedAt: hoursAgo(6), undoExpiresAt: inThreeDays() });
    await change({ usedAt: hoursAgo(1), undoExpiresAt: inThreeDays() }); // its own job is still trying
    await change({ usedAt: hoursAgo(80), undoExpiresAt: hoursAgo(8) }); // too late
    const exportsDir = await mkdtemp(join(tmpdir(), 'fieldnotes-housekeeping-'));
    const run = (m: Mailer | null) => expireExportsJob({ db, exportsDir, mailer: m, publicWebUrl: 'https://fieldnotes.example.org' }).run({}, context);
    expect(await run(null)).toMatchObject({ undoEmailsSent: 0 });
    expect(await run({ send: async () => Promise.reject(new Error('still down')) })).toMatchObject({ undoEmailsSent: 0 });
    expect(await run(mailer)).toMatchObject({ undoEmailsSent: 1 });
    expect(sent.map((m) => m.to)).toEqual([lost.oldEmail]);
    expect(undoLinkIn(sent[0]!.text)).not.toBeNull();
    expect(await run(mailer)).toMatchObject({ undoEmailsSent: 0 });
    await rm(exportsDir, { recursive: true });
  });

  it('waits for the confirmation that queued it to finish', async () => {
    const row = await change();
    let running!: Promise<unknown>;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${row.userId}::uuid FOR UPDATE`;
      await tx.emailChange.update({ where: { id: row.id }, data: { usedAt: new Date(), undoExpiresAt: inThreeDays() } });
      running = job().run({ changeId: row.id, email: 'changed' }, context);
      await new Promise((resolve) => setTimeout(resolve, 800));
      expect(sent).toEqual([]);
    });
    expect(await running).toEqual({ sent: true });
    expect(undoLinkIn(sent[0]!.text)).not.toBeNull();
  });

  it('"it was undone" goes to the address that had been new, only after an undo, with no link and no address', async () => {
    const row = await change({ usedAt: new Date(), undoExpiresAt: inThreeDays() });
    expect(await job().run({ changeId: row.id, email: 'undone' }, context)).toEqual({ sent: false });
    await db.emailChange.update({ where: { id: row.id }, data: { undoneAt: new Date() } });
    expect(await job().run({ changeId: row.id, email: 'undone' }, context)).toEqual({ sent: true });
    expect(sent.map((m) => m.to)).toEqual([row.newEmail]);
    expect(sent[0]!.text).not.toContain(row.oldEmail);
    expect(sent[0]!.text).not.toContain('https://');
  });

  it('sends no link for a change that is cancelled, used, expired, or of a deactivated account', async () => {
    const rows = [
      await change({ usedAt: new Date() }),
      await change({ expiresAt: new Date(Date.now() - 1000) }),
      await change({}, false),
    ];
    for (const changeId of [...rows.map((r) => r.id), randomUUID()]) {
      expect(await job().run({ changeId, email: 'link' }, context)).toEqual({ sent: false });
    }
    expect(sent).toEqual([]);
  });
});
