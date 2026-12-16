import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { tokenFromResetHash } from '@fieldnotes/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Mailer } from '../src/email/mailer.js';
import type { JobContext } from '../src/job-handler.js';
import { emailChangeJob } from '../src/jobs/email.js';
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

  async function change(over: { usedAt?: Date; expiresAt?: Date } = {}, isActive = true) {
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
