import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Model } from 'mongoose';
import request from 'supertest';
import { AppModule, configureApp } from '../src/app.module';
import { AppConfig, loadConfig } from '../src/config';
import { Role, User } from '../src/users/user.schema';

export const SEPAY_KEY = 'test-sepay-key';

export interface TestApp {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  cfg: AppConfig;
  stop: () => Promise<void>;
}

let replSet: MongoMemoryReplSet | undefined;

/** Uses TEST_MONGODB_URI (CI: real replica set) or starts an in-memory replica set (transactions need one). */
export async function startApp(env: Record<string, string> = {}): Promise<TestApp> {
  let uri = process.env.TEST_MONGODB_URI;
  if (!uri) {
    replSet ??= await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    uri = replSet.getUri();
  }
  const dbName = `edupay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const url = new URL(uri);
  url.pathname = `/${dbName}`;
  const cfg = loadConfig({
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    MONGODB_URI: url.toString(),
    SEPAY_API_KEY: SEPAY_KEY,
    APP_URL: 'http://app.test',
    API_URL: 'http://api.test',
    ...env,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(cfg, { schedule: false })] }).compile();
  const app = configureApp(moduleRef.createNestApplication(), cfg);
  await app.init();
  // Indexes (unique email, unique enrollment, text search) must exist before the tests race.
  for (const name of ['User', 'Course', 'Order', 'Enrollment', 'PaymentEvent']) {
    await app.get<Model<unknown>>(getModelToken(name)).syncIndexes();
  }
  return {
    app,
    cfg,
    http: () => request(app.getHttpServer()),
    stop: async () => {
      await app.get<Model<unknown>>(getModelToken(User.name)).db.dropDatabase();
      await app.close();
    },
  };
}

export async function stopReplSet() {
  await replSet?.stop();
  replSet = undefined;
}

let seq = 0;
/** Creates a user straight in the database (the register endpoint is rate limited). */
export async function register(t: TestApp, role: Role = Role.Student) {
  const email = `user${++seq}_${Date.now()}@test.dev`;
  const user = await t.app.get<Model<User>>(getModelToken(User.name)).create({ email, name: 'Người dùng', role });
  return { token: t.app.get(JwtService).sign({ sub: user.id }), id: user.id as string, email };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function publishedCourse(t: TestApp, price = 499_000, title = 'Lập trình Node.js') {
  const teacher = await register(t, Role.Instructor);
  const created = await t.http().post('/api/courses').set(bearer(teacher.token)).send({ title, price, description: `Khoá học ${title}` }).expect(201);
  await t.http().patch(`/api/courses/${created.body._id}`).set(bearer(teacher.token)).send({ published: true }).expect(200);
  return { id: created.body._id as string, slug: created.body.slug as string, price, teacher };
}

let paymentId = 1000;
export function sepay(t: TestApp, content: string, amount: number, opts: { id?: number; key?: string; type?: string } = {}) {
  return t
    .http()
    .post('/api/payments/sepay/webhook')
    .set('Authorization', `Apikey ${opts.key ?? SEPAY_KEY}`)
    .send({ id: opts.id ?? ++paymentId, content, transferType: opts.type ?? 'in', transferAmount: amount, referenceCode: 'FT123' });
}
