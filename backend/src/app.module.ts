import { DynamicModule, INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import helmet from 'helmet';
import { AuthController } from './auth/auth.controller';
import { GoogleOAuthService } from './auth/google-oauth.service';
import { AuthGuard } from './auth/roles';
import { AppConfig, CONFIG } from './config';
import { Course, CourseSchema } from './courses/course.schema';
import { CoursesController } from './courses/courses.controller';
import { Enrollment, EnrollmentSchema, Order, OrderSchema, PaymentEvent, PaymentEventSchema } from './orders/order.schema';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { User, UserSchema } from './users/user.schema';
import { UsersService } from './users/users.service';
import { HealthController } from './common/health.controller';

@Module({})
export class AppModule {
  static register(cfg: AppConfig, opts: { schedule?: boolean } = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        MongooseModule.forRoot(cfg.mongoUri, { autoIndex: true }),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Course.name, schema: CourseSchema },
          { name: Order.name, schema: OrderSchema },
          { name: Enrollment.name, schema: EnrollmentSchema },
          { name: PaymentEvent.name, schema: PaymentEventSchema },
        ]),
        JwtModule.register({ secret: cfg.jwtSecret, signOptions: { expiresIn: cfg.jwtTtlSeconds, algorithm: 'HS256' } }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
        ...(opts.schedule === false ? [] : [ScheduleModule.forRoot()]),
      ],
      controllers: [AuthController, CoursesController, OrdersController, HealthController],
      providers: [
        { provide: CONFIG, useValue: cfg },
        UsersService,
        GoogleOAuthService,
        OrdersService,
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    };
  }
}

/** Shared by main.ts and the tests so both run the exact same HTTP setup. */
export function configureApp(app: INestApplication, cfg: AppConfig): INestApplication {
  app.setGlobalPrefix('api');
  app.use(helmet());
  app.enableCors({ origin: cfg.appUrl, credentials: false });
  // whitelist + forbidNonWhitelisted: unknown fields (e.g. "role": "admin") are rejected, not silently stored.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  return app;
}
