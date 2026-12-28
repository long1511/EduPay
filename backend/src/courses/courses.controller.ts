import { Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { FilterQuery, Model, isValidObjectId } from 'mongoose';
import { AuthUser, CurrentUser, Public, Roles } from '../auth/roles';
import { Role } from '../users/user.schema';
import { Course } from './course.schema';

export class CreateCourseDto {
  @IsString() @Length(3, 150) title: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsInt() @Min(0) @Max(100_000_000) price: number;
}

export class UpdateCourseDto {
  @IsOptional() @IsString() @Length(3, 150) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) price?: number;
  @IsOptional() @IsBoolean() published?: boolean;
}

export class ListQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) size?: number;
}

export function slugify(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

@Controller('courses')
export class CoursesController {
  constructor(@InjectModel(Course.name) private readonly courses: Model<Course>) {}

  @Public()
  @Get()
  async list(@Query() query: ListQuery) {
    const page = query.page ?? 1;
    const size = query.size ?? 12;
    const filter: FilterQuery<Course> = { published: true };
    if (query.q?.trim()) filter.$text = { $search: query.q.trim() };
    const [items, total] = await Promise.all([
      this.courses
        .find(filter)
        .sort(query.q ? { score: { $meta: 'textScore' } } : { createdAt: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .select('title slug price description createdAt')
        .lean(),
      this.courses.countDocuments(filter),
    ]);
    return { items, page, size, total };
  }

  @Public()
  @Get(':slug')
  async get(@Param('slug') slug: string) {
    const course = await this.courses.findOne({ slug, published: true }).populate('instructor', 'name').lean();
    if (!course) throw new NotFoundException('Không tìm thấy khoá học');
    return course;
  }

  @Roles(Role.Instructor, Role.Admin)
  @Post()
  async create(@Body() dto: CreateCourseDto, @CurrentUser() user: AuthUser) {
    let slug = slugify(dto.title) || 'khoa-hoc';
    if (await this.courses.exists({ slug })) slug = `${slug}-${Date.now().toString(36)}`;
    return this.courses.create({ ...dto, slug, instructor: user.id, published: false });
  }

  @Roles(Role.Instructor, Role.Admin)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateCourseDto, @CurrentUser() user: AuthUser) {
    if (!isValidObjectId(id)) throw new NotFoundException('Không tìm thấy khoá học');
    const course = await this.courses.findById(id);
    if (!course) throw new NotFoundException('Không tìm thấy khoá học');
    // Instructors may only edit their own courses; admins may edit any.
    if (user.role !== Role.Admin && String(course.instructor) !== user.id) {
      throw new ForbiddenException('Bạn chỉ sửa được khoá học của mình');
    }
    // Only fields the client actually sent (the validated DTO also carries undefined ones).
    course.set(Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)));
    return course.save();
  }
}
