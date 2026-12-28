import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ timestamps: true })
export class Course {
  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true, unique: true })
  slug: string;

  @Prop({ default: '' })
  description: string;

  /** Price in VND (integer, no decimals). */
  @Prop({ required: true, min: 0 })
  price: number;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  instructor: Types.ObjectId;

  @Prop({ default: false, index: true })
  published: boolean;
}

export type CourseDocument = HydratedDocument<Course>;
export const CourseSchema = SchemaFactory.createForClass(Course);
// Full-text search over the catalogue; title matches weigh more.
CourseSchema.index({ title: 'text', description: 'text' }, { weights: { title: 5, description: 1 }, default_language: 'none' });
CourseSchema.index({ published: 1, createdAt: -1 });
