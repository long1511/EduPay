import { Role } from '../src/users/user.schema';
import { TestApp, bearer, register, startApp, stopReplSet } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.stop();
  await stopReplSet();
});

describe('auth', () => {
  it('registers, logs in and returns the profile', async () => {
    const reg = await t.http().post('/api/auth/register').send({ email: 'An@Test.dev', name: 'An', password: 'password123' }).expect(201);
    expect(reg.body.user).toMatchObject({ email: 'an@test.dev', role: 'student' });
    expect(reg.body.user.passwordHash).toBeUndefined();

    const login = await t.http().post('/api/auth/login').send({ email: 'an@test.dev', password: 'password123' }).expect(200);
    const me = await t.http().get('/api/auth/me').set(bearer(login.body.token)).expect(200);
    expect(me.body.email).toBe('an@test.dev');
  });

  it('rejects duplicate emails, bad passwords and unknown fields', async () => {
    await t.http().post('/api/auth/register').send({ email: 'dup@test.dev', name: 'An', password: 'password123' });
    await t.http().post('/api/auth/register').send({ email: 'DUP@test.dev', name: 'Bình', password: 'password123' }).expect(409);
    await t.http().post('/api/auth/login').send({ email: 'dup@test.dev', password: 'wrong-pass' }).expect(401);
    await t.http().post('/api/auth/login').send({ email: 'nobody@test.dev', password: 'whatever1' }).expect(401);
    // Mass assignment: a client cannot make itself admin.
    await t.http().post('/api/auth/register').send({ email: 'x@test.dev', name: 'X', password: 'password123', role: 'admin' }).expect(400);
    await t.http().post('/api/auth/register').send({ email: 'bad', name: 'X', password: 'short' }).expect(400);
  });

  it('requires a valid token and reads the role from the database', async () => {
    await t.http().get('/api/auth/me').expect(401);
    await t.http().get('/api/auth/me').set(bearer('not.a.token')).expect(401);

    const teacher = await register(t, Role.Instructor);
    await t.http().post('/api/courses').set(bearer(teacher.token)).send({ title: 'Khoá A', price: 1000 }).expect(201);
    // Demoted while the token is still valid: access stops immediately.
    const { getModelToken } = await import('@nestjs/mongoose');
    await t.app.get(getModelToken('User')).updateOne({ _id: teacher.id }, { role: Role.Student });
    await t.http().post('/api/courses').set(bearer(teacher.token)).send({ title: 'Khoá B', price: 1000 }).expect(403);
  });

  it('rate-limits login attempts', async () => {
    let last = 0;
    for (let i = 0; i < 7; i++) {
      last = (await t.http().post('/api/auth/login').send({ email: 'brute@test.dev', password: 'guess-1234' })).status;
    }
    expect(last).toBe(429);
  });
});
