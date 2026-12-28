import { Body, Controller, Get, HttpCode, Inject, Param, Post, Headers, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsIn, IsInt, IsMongoId, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { timingSafeEqual } from 'node:crypto';
import { AuthUser, CurrentUser, Public } from '../auth/roles';
import { AppConfig, CONFIG } from '../config';
import { OrdersService } from './orders.service';

export class CreateOrderDto {
  @IsMongoId() courseId: string;
}

/** Shape of a SePay webhook (fields we use; others are ignored). */
export class SepayWebhookDto {
  @IsInt() id: number;
  @IsString() @MaxLength(500) content: string;
  @IsIn(['in', 'out']) transferType: string;
  @IsInt() @Min(0) transferAmount: number;
  @IsOptional() @IsString() @MaxLength(100) referenceCode?: string;
}

@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Post('orders')
  async create(@Body() dto: CreateOrderDto, @CurrentUser() user: AuthUser) {
    return this.orders.transferInfo(await this.orders.create(user.id, dto.courseId));
  }

  @Get('orders/:code')
  async get(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.orders.transferInfo(await this.orders.getForUser(code, user.id));
  }

  @Get('me/courses')
  myCourses(@CurrentUser() user: AuthUser) {
    return this.orders.myCourses(user.id);
  }

  /** SePay calls this with "Authorization: Apikey <key>". */
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @Post('payments/sepay/webhook')
  async sepay(@Headers('authorization') authorization: string | undefined, @Body() body: SepayWebhookDto) {
    const expected = `Apikey ${this.cfg.sepay.apiKey}`;
    const given = Buffer.from(authorization ?? '');
    if (!this.cfg.sepay.apiKey || given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected))) {
      throw new UnauthorizedException('Invalid API key');
    }
    // SePay expects {success: true} once the event is accepted, whatever the business outcome.
    return { success: true, result: await this.orders.applyPayment(body) };
  }
}
