// `pnpm seed:demo`: a ready-made demo project in the local dev database, for
// trying Phase 6 on a phone and in the dashboard:
//   - project "Demo: livelihoods study";
//   - a research lead (demo.lead@example.com) for the dashboard;
//   - a field worker (demo.worker@example.com) with the participant prefix DW;
//   - a published survey and a published interview guide.
// Prints both passwords once (only hashes are stored; run again for new ones).
// Nothing outside the demo project and these two accounts is touched.
//
// Refuses to run unless DATABASE_URL points at this computer.
import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { databaseTarget, PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { formDefinitionSchema, interviewGuideProblems, normalizeEmail, type FormDefinition } from '@fieldnotes/shared';
import { PasswordService } from '../users/password.service.js';
import { isLocalDatabase } from './local-only.js';

const PROJECT_NAME = 'Demo: livelihoods study';
const LEAD = { email: 'demo.lead@example.com', name: 'Demo Research Lead' };
const WORKER = { email: 'demo.worker@example.com', name: 'Demo Field Worker', prefix: 'DW' };
/** Easy to type on a phone: no 0/O, 1/l/I. */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const SURVEY: FormDefinition = {
  questions: [
    { id: 'age', type: 'number', label: 'Age', required: true, min: 16, max: 100 },
    { id: 'years_here', type: 'number', label: 'Years living in Cape Town', required: true, min: 0, max: 80 },
    {
      id: 'main_work',
      type: 'single_choice',
      label: 'Main way of making a living',
      required: true,
      choices: [
        { id: 'trading', label: 'Trading / own shop' },
        { id: 'employed', label: 'Employed by someone' },
        { id: 'driving', label: 'Driving / transport' },
        { id: 'beauty', label: 'Hair and beauty' },
        { id: 'other', label: 'Other' },
      ],
    },
    { id: 'sends_money', type: 'yes_no', label: 'Sends money home to Nigeria', required: false },
    { id: 'arrived', type: 'date', label: 'Date of arrival in South Africa (roughly)', required: false },
    { id: 'notes', type: 'short_text', label: 'Anything else', required: false },
  ],
};

const GUIDE: FormDefinition = {
  questions: [
    { id: 'arrival', type: 'long_text', label: 'Tell me how you came to Cape Town.', required: false },
    { id: 'first_job', type: 'long_text', label: 'How did you find your first way of earning money here?', required: false },
    { id: 'now', type: 'long_text', label: 'How do you make a living now? Walk me through a normal week.', required: false },
    { id: 'networks', type: 'long_text', label: 'Who do you turn to when things are difficult?', required: false },
    { id: 'future', type: 'long_text', label: 'Where do you see yourself in five years?', required: false },
  ],
};

function readablePassword(): string {
  const chars = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

async function main() {
  const rootEnv = resolve(import.meta.dirname, '../../../../.env');
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
  const url = process.env.DATABASE_URL;
  if (process.env.NODE_ENV === 'production' || !isLocalDatabase(url)) {
    console.error(
      `Refusing to run: seed:demo only writes to a database on this computer (localhost / 127.0.0.1).\n` +
        `DATABASE_URL points at ${url ? databaseTarget(url) : '(not set)'}.`,
    );
    process.exit(1);
  }

  // The forms are checked with the same rules the API uses.
  formDefinitionSchema.parse(SURVEY);
  formDefinitionSchema.parse(GUIDE);
  if (interviewGuideProblems(GUIDE).length > 0) throw new Error('The demo guide must have open questions only.');

  const db = new PrismaClient(prismaClientOptions(url!));
  const passwords = new PasswordService();
  try {
    // Two demo accounts: created, or given a new password (old sessions ended).
    const account = async (who: { email: string; name: string }) => {
      const email = normalizeEmail(who.email);
      const password = readablePassword();
      const passwordHash = await passwords.hash(password);
      const existing = await db.user.findUnique({ where: { email }, select: { id: true, isPlatformOwner: true } });
      if (existing?.isPlatformOwner) {
        throw new Error(`${email} runs this server (platform owner); not changing it.`);
      }
      if (existing) {
        await db.$transaction([
          db.user.update({ where: { id: existing.id }, data: { passwordHash, isActive: true, name: who.name } }),
          db.session.updateMany({
            where: { userId: existing.id, revokedAt: null },
            data: { revokedAt: new Date(), revokedReason: 'password_reset' },
          }),
        ]);
        return { id: existing.id, email, password };
      }
      const created = await db.user.create({ data: { email, name: who.name, passwordHash }, select: { id: true } });
      return { id: created.id, email, password };
    };
    const lead = await account(LEAD);
    const worker = await account(WORKER);

    const project =
      (await db.project.findFirst({ where: { name: PROJECT_NAME }, select: { id: true } })) ??
      (await db.project.create({
        data: { name: PROJECT_NAME, description: 'Made by pnpm seed:demo for trying participants and recorded interviews.' },
        select: { id: true },
      }));

    await db.projectMember.upsert({
      where: { projectId_userId: { projectId: project.id, userId: lead.id } },
      create: { projectId: project.id, userId: lead.id, role: 'OWNER' },
      update: { role: 'OWNER' },
    });
    // The prefix may be taken by someone else in the demo project (set by hand): then keep theirs.
    const prefixHolder = await db.projectMember.findFirst({
      where: { projectId: project.id, participantPrefix: WORKER.prefix, NOT: { userId: worker.id } },
      select: { userId: true },
    });
    const prefix = prefixHolder ? null : WORKER.prefix;
    await db.projectMember.upsert({
      where: { projectId_userId: { projectId: project.id, userId: worker.id } },
      create: { projectId: project.id, userId: worker.id, role: 'COLLECTOR', participantPrefix: prefix },
      update: { role: 'COLLECTOR', ...(prefix ? { participantPrefix: prefix } : {}) },
    });

    // The two forms, published (only if not there yet: published versions never change).
    const publish = async (title: string, kind: 'SURVEY' | 'INTERVIEW_GUIDE', definition: FormDefinition) => {
      const existing = await db.form.findFirst({ where: { projectId: project.id, title }, select: { id: true } });
      if (existing) return 'already there';
      await db.form.create({
        data: {
          projectId: project.id,
          title,
          kind,
          createdById: lead.id,
          versions: { create: { version: 1, schemaJson: definition, publishedAt: new Date() } },
        },
      });
      return 'published';
    };
    const survey = await publish('Demo household survey', 'SURVEY', SURVEY);
    const guide = await publish('Demo interview guide', 'INTERVIEW_GUIDE', GUIDE);

    console.log(`\nDemo project "${PROJECT_NAME}" in ${databaseTarget(url!)}:\n`);
    console.log('  Dashboard (research lead)');
    console.log(`    Email:     ${lead.email}`);
    console.log(`    Password:  ${lead.password}\n`);
    console.log(`  Phone app (field worker, participant prefix ${prefix ?? '(kept: DW belongs to someone else)'})`);
    console.log(`    Email:     ${worker.email}`);
    console.log(`    Password:  ${worker.password}\n`);
    console.log(`  Forms: Demo household survey (${survey}), Demo interview guide (${guide})\n`);
    console.log('The passwords are shown only this once (only hashes are stored).');
    console.log('Run `pnpm seed:demo` again for new ones; nothing else is changed.\n');
  } finally {
    await db.$disconnect();
  }
}

await main();
