// `pnpm seed:demo`: a ready-made demo project in the local dev database, for
// trying FieldNotes out and for recording a demo without showing anyone's data:
//   - project "DEMO (made-up data): livelihoods study";
//   - a research lead (demo.lead@example.com) for the dashboard;
//   - a field worker (demo.worker@example.com) with the participant prefix DW;
//   - a published survey and interview guide, and eight MADE-UP participants
//     (DEMO-001...) with survey answers, interview notes and transcripts
//     (demo-data.ts): enough for AI themes to find something.
// Prints both passwords once (only hashes are stored; run again for new ones).
// Nothing outside the demo project and these two accounts is touched, and the
// AI switches stay as they are (off until someone turns them on).
//
// Refuses to run unless DATABASE_URL points at this computer.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { databaseTarget, PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { PasswordService } from '../users/password.service.js';
import { DEMO_GUIDE_TITLE, DEMO_SURVEY_TITLE } from './demo-data.js';
import { seedDemoProject } from './demo-project.js';
import { isLocalDatabase } from './local-only.js';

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

  const db = new PrismaClient(prismaClientOptions(url!));
  try {
    const demo = await seedDemoProject(db, new PasswordService());
    console.log(`\nDemo project "${demo.projectName}" in ${databaseTarget(url!)}:\n`);
    console.log('  Dashboard (research lead)');
    console.log(`    Email:     ${demo.lead.email}`);
    console.log(`    Password:  ${demo.lead.password}\n`);
    console.log(`  Phone app (field worker, participant prefix ${demo.prefix ?? '(kept: DW belongs to someone else)'})`);
    console.log(`    Email:     ${demo.worker.email}`);
    console.log(`    Password:  ${demo.worker.password}\n`);
    console.log(`  Forms: ${DEMO_SURVEY_TITLE}, ${DEMO_GUIDE_TITLE}`);
    const added = demo.participantsAdded > 0 ? `${demo.participantsAdded} added` : 'already there';
    console.log(`  Made-up participants (DEMO-001...): ${added}\n`);
    console.log('The passwords are shown only this once (only hashes are stored).');
    console.log('Run `pnpm seed:demo` again for new ones; nothing else is changed.');
    console.log('AI themes stay off until you turn them on: README, "Recording a demo safely".\n');
  } finally {
    await db.$disconnect();
  }
}

await main();
