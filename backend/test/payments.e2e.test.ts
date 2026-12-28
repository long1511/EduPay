import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Order } from '../src/orders/order.schema';
import { OrdersService } from '../src/orders/orders.service';
import { TestApp, bearer, publishedCourse, register, sepay, startApp, stopReplSet } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.stop();
  await stopReplSet();
});

async function buy(price = 499_000) {
  const course = await publishedCourse(t, price);
  const student = await register(t);
  const res = await t.http().post('/api/orders').set(bearer(student.token)).send({ courseId: course.id }).expect(201);
  return { course, student, order: res.body };
}

const myCourses = async (token: string) => (await t.http().get('/api/me/courses').set(bearer(token)).expect(200)).body;

describe('orders and SePay webhook', () => {
  it('creates an order with transfer details; clicking buy twice returns the same order', async () => {
    const { course, student, order } = await buy();
    expect(order).toMatchObject({ status: 'pending', amount: 499_000, transferNote: order.code });
    expect(order.code).toMatch(/^EDU[A-Z0-9]{8}$/);
    expect(order.qrUrl).toContain(`amount=499000`);
    const again = await t.http().post('/api/orders').set(bearer(student.token)).send({ courseId: course.id }).expect(201);
    expect(again.body.code).toBe(order.code);
  });

  it('a matching transfer marks the order paid and enrolls the student', async () => {
    const { course, student, order } = await buy();
    const res = await sepay(t, `CK ${order.code} thanh toan khoa hoc`, 499_000).expect(200);
    expect(res.body).toEqual({ success: true, result: 'paid' });

    const status = await t.http().get(`/api/orders/${order.code}`).set(bearer(student.token)).expect(200);
    expect(status.body.status).toBe('paid');
    const owned = await myCourses(student.token);
    expect(owned.map((e: { course: { _id: string } }) => String(e.course._id))).toEqual([course.id]);
    await t.http().post('/api/orders').set(bearer(student.token)).send({ courseId: course.id }).expect(409);
  });

  it('a redelivered webhook is applied once', async () => {
    const { student, order } = await buy();
    await sepay(t, order.code, 499_000, { id: 777001 }).expect(200);
    const retry = await sepay(t, order.code, 499_000, { id: 777001 }).expect(200);
    expect(retry.body.result).toBe('duplicate');
    expect(await myCourses(student.token)).toHaveLength(1);
  });

  it('two different transfers for the same order racing still give one enrollment', async () => {
    const { student, order } = await buy();
    const results = await Promise.all([sepay(t, order.code, 499_000), sepay(t, order.code, 499_000), sepay(t, order.code, 499_000)]);
    const outcomes = results.map((r) => r.body.result).sort();
    expect(outcomes.filter((o) => o === 'paid')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'already_paid')).toHaveLength(2);
    expect(await myCourses(student.token)).toHaveLength(1);
  });

  it('wrong amount, unknown code, outgoing transfers and a bad API key do not enroll', async () => {
    const { student, order } = await buy();
    expect((await sepay(t, order.code, 1_000).expect(200)).body.result).toBe('amount_mismatch');
    expect((await sepay(t, 'EDUZZZZZZZZ', 499_000).expect(200)).body.result).toBe('unknown_order');
    expect((await sepay(t, 'chuyen tien an trua', 50_000).expect(200)).body.result).toBe('no_order_code');
    expect((await sepay(t, order.code, 499_000, { type: 'out' }).expect(200)).body.result).toBe('ignored_outgoing');
    await sepay(t, order.code, 499_000, { key: 'wrong' }).expect(401);
    await t.http().post('/api/payments/sepay/webhook').send({ id: 1, content: order.code, transferType: 'in', transferAmount: 499000 }).expect(401);
    // Rejected before validation: an empty body with a wrong key is 401, not 400.
    await t.http().post('/api/payments/sepay/webhook').set('Authorization', 'Apikey wrong').send({}).expect(401);
    expect(await myCourses(student.token)).toHaveLength(0);
  });

  it('customers only see their own orders', async () => {
    const { order } = await buy();
    const stranger = await register(t);
    await t.http().get(`/api/orders/${order.code}`).set(bearer(stranger.token)).expect(404);
  });

  it('the background job expires stale orders; a late payment still enrolls', async () => {
    const { student, order } = await buy();
    const service = t.app.get(OrdersService);
    expect(await service.expireStale(new Date(Date.now() - 60_000))).toBe(0); // not due yet
    expect(await service.expireStale(new Date(Date.now() + 31 * 60_000))).toBeGreaterThanOrEqual(1);
    const orders = t.app.get<Model<Order>>(getModelToken(Order.name));
    expect((await orders.findOne({ code: order.code }))?.status).toBe('expired');

    expect((await sepay(t, order.code, 499_000).expect(200)).body.result).toBe('paid');
    expect(await myCourses(student.token)).toHaveLength(1);
  });

  it('the price is fixed when the order is created', async () => {
    const { course, student, order } = await buy(300_000);
    await t.http().patch(`/api/courses/${course.id}`).set(bearer(course.teacher.token)).send({ price: 900_000 }).expect(200);
    const again = await t.http().get(`/api/orders/${order.code}`).set(bearer(student.token)).expect(200);
    expect(again.body.amount).toBe(300_000);
  });
});
