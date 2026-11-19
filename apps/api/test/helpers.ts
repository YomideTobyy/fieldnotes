import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Role } from '@fieldnotes/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { UsersService } from '../src/users/users.service.js';

/** Boots the whole API in memory, against this test file's database. */
export async function startApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return app;
}

/** Creates a user directly (no admin token needed) and logs in over HTTP. */
export async function createUserAndLogin(
  app: NestExpressApplication,
  role: Role,
  email = `${role.toLowerCase()}@example.com`,
): Promise<{ id: string; token: string }> {
  const password = 'test-password-123';
  const user = await app
    .get(UsersService)
    .create({ email, password, name: `Test ${role}`, role });
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  return { id: user.id, token: res.body.accessToken as string };
}
