import { Body, CanActivate, Controller, ExecutionContext, Get, HttpCode, Inject, Injectable, Param, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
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

/**
 * Checks "Authorization: Apikey <key>" before anything else runs (guards run before validation pipes),
 * so an unauthenticated caller learns nothing about the expected payload.
 */
@Injectable()
export class SepayApiKeyGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  canActivate(ctx: ExecutionContext): boolean {
    const given = Buffer.from(String(ctx.switchToHttp().getRequest().headers.authorization ?? ''));
    const expected = Buffer.from(`Apikey ${this.cfg.sepay.apiKey}`);
    if (!this.cfg.sepay.apiKey || given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UnauthorizedException('Invalid API key');
    }
    return true;
  }
}

@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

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
  @UseGuards(SepayApiKeyGuard)
  @Post('payments/sepay/webhook')
  async sepay(@Body() body: SepayWebhookDto) {
    // SePay expects {success: true} once the event is accepted, whatever the business outcome.
    return { success: true, result: await this.orders.applyPayment(body) };
  }
}
