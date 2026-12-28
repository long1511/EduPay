import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomInt } from 'node:crypto';
import { Connection, Model, isValidObjectId } from 'mongoose';
import { AppConfig, CONFIG } from '../config';
import { Course } from '../courses/course.schema';
import { Enrollment, Order, OrderDocument, OrderStatus, PaymentEvent } from './order.schema';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ORDER_CODE = /EDU[A-HJ-NP-Z2-9]{8}/;

export interface SepayPayload {
  id: number;
  content: string;
  transferType: string;
  transferAmount: number;
  referenceCode?: string;
}

@Injectable()
export class OrdersService {
  private readonly log = new Logger(OrdersService.name);

  constructor(
    @InjectModel(Order.name) private readonly orders: Model<Order>,
    @InjectModel(Course.name) private readonly courses: Model<Course>,
    @InjectModel(Enrollment.name) private readonly enrollments: Model<Enrollment>,
    @InjectModel(PaymentEvent.name) private readonly events: Model<PaymentEvent>,
    @InjectConnection() private readonly connection: Connection,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private newCode(): string {
    let s = 'EDU';
    for (let i = 0; i < 8; i++) s += CODE_CHARS[randomInt(CODE_CHARS.length)];
    return s;
  }

  /** Opens an order, or returns the still-valid pending one, so clicking "buy" twice is harmless. */
  async create(userId: string, courseId: string): Promise<OrderDocument> {
    if (!isValidObjectId(courseId)) throw new NotFoundException('Không tìm thấy khoá học');
    const course = await this.courses.findOne({ _id: courseId, published: true });
    if (!course) throw new NotFoundException('Không tìm thấy khoá học');
    if (await this.enrollments.exists({ user: userId, course: course._id })) {
      throw new ConflictException('Bạn đã sở hữu khoá học này');
    }
    const open = await this.orders.findOne({ user: userId, course: course._id, status: OrderStatus.Pending, expiresAt: { $gt: new Date() } });
    if (open) return open;
    return this.orders.create({
      code: this.newCode(),
      user: userId,
      course: course._id,
      amount: course.price, // price copied now; later price changes do not affect this order
      status: OrderStatus.Pending,
      expiresAt: new Date(Date.now() + this.cfg.orderTtlMinutes * 60_000),
    });
  }

  async getForUser(code: string, userId: string): Promise<OrderDocument> {
    const order = await this.orders.findOne({ code, user: userId });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng'); // same answer for "not yours"
    return order;
  }

  transferInfo(order: OrderDocument) {
    const b = this.cfg.bank;
    return {
      code: order.code,
      status: order.status,
      amount: order.amount,
      expiresAt: order.expiresAt,
      bank: b.name,
      account: b.account,
      holder: b.holder,
      transferNote: order.code,
      qrUrl: `https://img.vietqr.io/image/${encodeURIComponent(b.name)}-${encodeURIComponent(b.account)}-compact2.png?amount=${order.amount}&addInfo=${order.code}`,
    };
  }

  /**
   * Applies a bank-transfer notification exactly once, inside a MongoDB transaction:
   * record the event (unique provider id) + mark the order paid + enroll the student.
   */
  async applyPayment(p: SepayPayload): Promise<string> {
    if (p.transferType !== 'in') return this.record(p, 'ignored_outgoing');
    const code = p.content.toUpperCase().match(ORDER_CODE)?.[0];
    if (!code) return this.record(p, 'no_order_code');

    const session = await this.connection.startSession();
    try {
      let result = '';
      await session.withTransaction(async () => {
        await this.events.create([{ providerId: String(p.id), result: 'processing', orderCode: code, amount: p.transferAmount }], { session });
        const order = await this.orders.findOne({ code }).session(session);
        if (!order) result = 'unknown_order';
        else if (order.status === OrderStatus.Paid) result = 'already_paid';
        else if (p.transferAmount !== order.amount) result = 'amount_mismatch';
        else {
          // A transfer that arrives after expiry still counts: the student has paid.
          order.status = OrderStatus.Paid;
          order.paidAt = new Date();
          order.paymentRef = p.referenceCode ?? String(p.id);
          await order.save({ session });
          await this.enrollments.updateOne(
            { user: order.user, course: order.course },
            { $setOnInsert: { orderCode: order.code } },
            { upsert: true, session },
          );
          result = 'paid';
        }
        await this.events.updateOne({ providerId: String(p.id) }, { result }, { session });
      });
      if (result !== 'paid') this.log.warn(`payment ${p.id}: ${result}`);
      return result;
    } catch (e: unknown) {
      if ((e as { code?: number }).code === 11000) return 'duplicate';
      throw e;
    } finally {
      await session.endSession();
    }
  }

  private async record(p: SepayPayload, result: string): Promise<string> {
    try {
      await this.events.create({ providerId: String(p.id), result, amount: p.transferAmount });
      return result;
    } catch (e: unknown) {
      if ((e as { code?: number }).code === 11000) return 'duplicate';
      throw e;
    }
  }

  myCourses(userId: string) {
    return this.enrollments.find({ user: userId }).populate('course', 'title slug').sort({ createdAt: -1 }).lean();
  }

  /** Background job: pending orders past their deadline become expired. */
  @Cron(CronExpression.EVERY_MINUTE)
  async expireStale(now = new Date()): Promise<number> {
    const res = await this.orders.updateMany({ status: OrderStatus.Pending, expiresAt: { $lte: now } }, { status: OrderStatus.Expired });
    if (res.modifiedCount) this.log.log(`expired ${res.modifiedCount} orders`);
    return res.modifiedCount;
  }
}
