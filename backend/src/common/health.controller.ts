import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { SkipThrottle } from '@nestjs/throttler';
import { Connection } from 'mongoose';
import { Public } from '../auth/roles';

@Controller('health')
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Public()
  @SkipThrottle()
  @Get()
  async check() {
    if (this.connection.readyState !== 1) throw new ServiceUnavailableException('database not connected');
    await this.connection.db?.admin().ping();
    return { status: 'ok' };
  }
}
