import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import * as bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { AppConfig, CONFIG } from '../config';
import { UserDocument } from '../users/user.schema';
import { UsersService, toPublic } from '../users/users.service';
import { LoginDto, RegisterDto } from './dto';
import { GoogleOAuthService } from './google-oauth.service';
import { AuthUser, CurrentUser, Public } from './roles';

const OAUTH_COOKIE = 'edupay_oauth';
// Compared against when the email is unknown, so response time does not reveal registered emails.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly google: GoogleOAuthService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private issue(user: UserDocument) {
    return { token: this.jwt.sign({ sub: user.id }), user: toPublic(user) };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    const user = await this.users.create({ email: dto.email, name: dto.name.trim(), passwordHash: await bcrypt.hash(dto.password, 10) });
    return this.issue(user);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(@Body() dto: LoginDto) {
    const user = await this.users.findByEmailWithPassword(dto.email);
    const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !user.passwordHash || !ok) throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    return this.issue(user);
  }

  @Get('me')
  async me(@CurrentUser() current: AuthUser) {
    const user = await this.users.findById(current.id);
    if (!user) throw new UnauthorizedException();
    return toPublic(user);
  }

  @Public()
  @Get('google')
  googleStart(@Res() res: Response) {
    if (!this.google.enabled) throw new NotFoundException('Đăng nhập Google chưa được cấu hình');
    const { url, cookie } = this.google.start();
    res.cookie(OAUTH_COOKIE, cookie, {
      httpOnly: true,
      sameSite: 'lax', // sent on the top-level redirect back from Google
      secure: this.cfg.apiUrl.startsWith('https://'),
      maxAge: 10 * 60_000,
      path: '/api/auth/google',
    });
    res.redirect(url);
  }

  @Public()
  @Get('google/callback')
  async googleCallback(@Query() query: { code?: string; state?: string; error?: string }, @Req() req: Request, @Res() res: Response) {
    res.clearCookie(OAUTH_COOKIE, { path: '/api/auth/google' });
    try {
      const profile = await this.google.finish(query, readCookie(req, OAUTH_COOKIE));
      const user = await this.users.upsertGoogle(profile.sub, profile.email, profile.name);
      // Token in the URL fragment: browsers never send it to any server or write it to access logs.
      res.redirect(`${this.cfg.appUrl}/auth/callback#token=${encodeURIComponent(this.issue(user).token)}`);
    } catch (e) {
      const msg = e instanceof UnauthorizedException ? e.message : 'Đăng nhập Google thất bại';
      res.redirect(`${this.cfg.appUrl}/login?error=${encodeURIComponent(msg)}`);
    }
  }
}
