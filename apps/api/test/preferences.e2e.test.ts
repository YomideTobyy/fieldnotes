import type { NestExpressApplication } from '@nestjs/platform-express';
import { DEFAULT_PREFERENCES, meResponseSchema, preferencesSchema } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAccount, startApp, type TestAccount } from './helpers.js';

// Phase 10: display preferences, stored per account.
describe('preferences (e2e)', () => {
  let app: NestExpressApplication;
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount) => ({ Authorization: `Bearer ${a.token}` });

  beforeAll(async () => void (app = await startApp()));
  afterAll(async () => void (await app?.close()));

  it('start as the defaults, change one at a time, and belong to one account', async () => {
    const me = await createAccount(app, 'Me');
    const other = await createAccount(app, 'Someone else');
    const change = (body: object) => api().patch('/me/preferences').set(as(me)).send(body);
    expect((await api().get('/me/preferences').set(as(me)).expect(200)).body).toEqual(DEFAULT_PREFERENCES);

    const saved = await change({ timeZone: 'Africa/Johannesburg', theme: 'dark' }).expect(200);
    expect(preferencesSchema.strict().parse(saved.body)).toEqual({ ...DEFAULT_PREFERENCES, timeZone: 'Africa/Johannesburg', theme: 'dark' });
    await change({ dateFormat: 'iso', textSize: 'large', language: 'en' }).expect(200);
    // The dashboard and the app both read them with the account itself.
    const mine = meResponseSchema.strict().parse((await api().get('/me').set(as(me)).expect(200)).body);
    expect(mine.preferences).toEqual({ timeZone: 'Africa/Johannesburg', theme: 'dark', dateFormat: 'iso', textSize: 'large', language: 'en' });
    // null: back to the device's time zone.
    expect((await change({ timeZone: null }).expect(200)).body.timeZone).toBeNull();
    expect((await api().get('/me').set(as(other)).expect(200)).body.preferences).toEqual(DEFAULT_PREFERENCES);
  });

  it('refuses unknown values and fields, and needs a sign-in', async () => {
    const me = await createAccount(app, 'Me');
    const bad: object[] = [
      {},
      { timeZone: 'Mars/Olympus' },
      { theme: 'pink' },
      { textSize: 'huge' },
      { language: 'xx' },
      { dateFormat: '' },
      { userId: me.id, theme: 'dark' },
    ];
    for (const body of bad) await api().patch('/me/preferences').set(as(me)).send(body).expect(400);
    await api().get('/me/preferences').expect(401);
    await api().patch('/me/preferences').send({ theme: 'dark' }).expect(401);
  });

  it('a stored value this version no longer knows falls back to its default', async () => {
    const me = await createAccount(app, 'Me');
    await app.get(PrismaService).userPreferences.create({ data: { userId: me.id, theme: 'sepia', textSize: 'large' } });
    expect((await api().get('/me').set(as(me)).expect(200)).body.preferences).toEqual({ ...DEFAULT_PREFERENCES, textSize: 'large' });
  });
});
