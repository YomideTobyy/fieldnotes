import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ProjectRole } from '@fieldnotes/shared';
import request from 'supertest';
import { AiService } from '../src/ai/ai.service.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ProjectsService } from '../src/projects/projects.service.js';
import { PasswordService } from '../src/users/password.service.js';
import { UsersService } from '../src/users/users.service.js';

/**
 * Boots the whole API in memory, against this test file's database. Projects
 * can be started by anyone (LEAD_SIGNUP=open) unless a test says otherwise.
 */
export async function startApp(options: { leadSignup?: 'open' | 'closed' } = {}): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  app.get(ProjectsService).leadSignup = options.leadSignup ?? 'open';
  return app;
}

export interface TestAccount {
  id: string;
  email: string;
  token: string;
  /** The project this account was put in by createUserAndLogin (or undefined). */
  projectId: string;
}

const password = 'test-password-123';

/**
 * Puts an account straight into the database (tests only). The API itself
 * has no route for this: people sign up themselves (Phase 9g removed the
 * platform owner's "new account with a password").
 */
export async function insertUser(
  app: NestExpressApplication,
  input: { email: string; password: string; name: string; isPlatformOwner?: boolean },
) {
  const { password: plain, ...rest } = input;
  return app.get(UsersService).insert({ ...rest, passwordHash: await app.get(PasswordService).hash(plain) });
}

/** Creates an account directly (no project) and signs it in over HTTP. */
export async function createAccount(
  app: NestExpressApplication,
  name = 'Test account',
  email = `account-${randomUUID().slice(0, 8)}@example.com`,
): Promise<TestAccount> {
  const user = await insertUser(app, { email, password, name });
  const res = await request(app.getHttpServer()).post('/auth/login').send({ email, password }).expect(200);
  return { id: user.id, email, token: res.body.accessToken as string, projectId: '' };
}

/** Starts a project as `owner` (over HTTP: the creator becomes its OWNER). Returns its id. */
export async function createProject(app: NestExpressApplication, owner: TestAccount, name = 'Test project'): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/projects')
    .set({ Authorization: `Bearer ${owner.token}` })
    .send({ name })
    .expect(201);
  return res.body.id as string;
}

/** Makes `user` a member of `projectId` with `role` (directly in the database). */
export async function addMember(app: NestExpressApplication, projectId: string, userId: string, role: ProjectRole) {
  await app.get(PrismaService).projectMember.upsert({
    where: { projectId_userId: { projectId, userId } },
    create: { projectId, userId, role },
    update: { role },
  });
}

/** One shared project per app (test file), made on first use. */
const fileProjects = new WeakMap<NestExpressApplication, Promise<string>>();

/**
 * The tests written before projects existed think in two roles. Each becomes
 * the matching role in one shared project of this test file:
 *   'ADMIN' / 'OWNER'          -> a research lead (OWNER)
 *   'ENUMERATOR' / 'COLLECTOR' -> a field worker (COLLECTOR)
 * Returns the account, signed in, with that project's id.
 */
export async function createUserAndLogin(
  app: NestExpressApplication,
  role: 'ADMIN' | 'ENUMERATOR' | ProjectRole,
  email = `${role.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`,
): Promise<TestAccount> {
  const account = await createAccount(app, `Test ${role}`, email);
  let projectId = fileProjects.get(app);
  if (!projectId) {
    projectId = (async () => {
      const founder = await createAccount(app, 'Project founder');
      return createProject(app, founder, 'Shared test project');
    })();
    fileProjects.set(app, projectId);
  }
  const id = await projectId;
  await addMember(app, id, account.id, role === 'ADMIN' || role === 'OWNER' ? 'OWNER' : 'COLLECTOR');
  return { ...account, projectId: id };
}

/** A server set up for an AI service, as AiService sees it (there is never a key in it). */
export const TEST_AI = {
  provider: 'openai',
  providerName: 'OpenAI',
  model: 'gpt-test',
  keyConfigured: true,
  keyVariable: 'OPENAI_API_KEY',
} as const;

/**
 * Turns AI themes on for the server and these projects (Phase 10: both are off
 * by default), directly in the database, with the highest daily limit.
 */
export async function turnOnAi(app: NestExpressApplication, ...projectIds: string[]) {
  const prisma = app.get(PrismaService);
  app.get(AiService).config = { ...TEST_AI };
  await prisma.platformSettings.update({ where: { id: 1 }, data: { aiEnabled: true, aiDailyLimit: 100 } });
  await prisma.project.updateMany({ where: { id: { in: projectIds } }, data: { aiProvider: 'openai' } });
}
