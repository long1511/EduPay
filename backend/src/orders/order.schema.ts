import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export enum OrderStatus {
  Pending = 'pending',
  Paid = 'paid',
  Expired = 'expired',
}

@Schema({ timestamps: true })
export class Order {
  /** Put in the bank transfer note; the payment webhook matches on it. */
  @Prop({ required: true, unique: true })
  code: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  user: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Course', required: true })
  course: Types.ObjectId;

  @Prop({ required: true, min: 0 })
  amount: number;

  @Prop({ required: true, enum: OrderStatus, default: OrderStatus.Pending })
  status: OrderStatus;

  @Prop({ required: true })
  expiresAt: Date;

  @Prop()
  paidAt?: Date;

  @Prop()
  paymentRef?: string;
}

export type OrderDocument = HydratedDocument<Order>;
export const OrderSchema = SchemaFactory.createForClass(Order);
OrderSchema.index({ user: 1, course: 1, status: 1 });
OrderSchema.index({ status: 1, expiresAt: 1 }); // used by the expiry job

@Schema({ timestamps: true })
export class Enrollment {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  user: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Course', required: true })
  course: Types.ObjectId;

  @Prop({ required: true })
  orderCode: string;
}

export const EnrollmentSchema = SchemaFactory.createForClass(Enrollment);
// One enrollment per student per course, even if two payments race.
EnrollmentSchema.index({ user: 1, course: 1 }, { unique: true });

/** Every webhook delivery, kept so a retried delivery is applied once. */
@Schema({ timestamps: true })
export class PaymentEvent {
  @Prop({ required: true, unique: true })
  providerId: string;

  @Prop({ required: true })
  result: string;

  @Prop()
  orderCode?: string;

  @Prop({ required: true })
  amount: number;
}

export const PaymentEventSchema = SchemaFactory.createForClass(PaymentEvent);
