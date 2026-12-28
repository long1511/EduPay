import { Role } from '../src/users/user.schema';
import { TestApp, bearer, publishedCourse, register, startApp, stopReplSet } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.stop();
  await stopReplSet();
});

describe('courses', () => {
  it('only instructors and admins create courses; drafts stay hidden', async () => {
    const student = await register(t);
    await t.http().post('/api/courses').set(bearer(student.token)).send({ title: 'Hack', price: 1 }).expect(403);

    const teacher = await register(t, Role.Instructor);
    const draft = await t.http().post('/api/courses').set(bearer(teacher.token)).send({ title: 'Tiếng Anh giao tiếp', price: 299000 }).expect(201);
    expect(draft.body.slug).toBe('tieng-anh-giao-tiep');
    expect(draft.body.published).toBe(false);
    await t.http().get(`/api/courses/${draft.body.slug}`).expect(404);
  });

  it('an instructor cannot edit another instructor’s course; an admin can', async () => {
    const course = await publishedCourse(t);
    const other = await register(t, Role.Instructor);
    await t.http().patch(`/api/courses/${course.id}`).set(bearer(other.token)).send({ price: 1 }).expect(403);
    const admin = await register(t, Role.Admin);
    const res = await t.http().patch(`/api/courses/${course.id}`).set(bearer(admin.token)).send({ price: 399000 }).expect(200);
    expect(res.body.price).toBe(399000);
    await t.http().patch('/api/courses/not-an-id').set(bearer(admin.token)).send({ price: 1 }).expect(404);
  });

  it('lists published courses with full-text search and pagination', async () => {
    await publishedCourse(t, 100000, 'MongoDB cơ bản');
    await publishedCourse(t, 200000, 'React nâng cao');
    const all = await t.http().get('/api/courses?size=50').expect(200);
    expect(all.body.items.every((c: { title: string }) => c.title)).toBe(true);

    const found = await t.http().get('/api/courses?q=MongoDB').expect(200);
    expect(found.body.items[0].title).toBe('MongoDB cơ bản');
    expect(found.body.items.find((c: { title: string }) => c.title === 'React nâng cao')).toBeUndefined();

    await t.http().get('/api/courses?size=500').expect(400);
  });
});
