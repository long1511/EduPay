import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppConfig, CONFIG } from '../config';

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
}

const b64url = (buf: Buffer) => buf.toString('base64url');

/**
 * OAuth 2.0 authorization code flow with PKCE against Google (endpoints are configurable so tests
 * can point them at a fake provider). The random `state` and the PKCE verifier stay in a short-lived
 * httpOnly cookie, never in the URL.
 */
@Injectable()
export class GoogleOAuthService {
  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  get enabled(): boolean {
    return Boolean(this.cfg.google.clientId && this.cfg.google.clientSecret);
  }

  get redirectUri(): string {
    return `${this.cfg.apiUrl}/api/auth/google/callback`;
  }

  start(): { url: string; cookie: string } {
    const state = b64url(randomBytes(24));
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const url = new URL(this.cfg.google.authorizeUrl);
    url.search = new URLSearchParams({
      client_id: this.cfg.google.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { url: url.toString(), cookie: `${state}.${verifier}` };
  }

  /** Validates state, exchanges the code and returns the verified Google profile. */
  async finish(query: { code?: string; state?: string; error?: string }, cookie: string | undefined): Promise<GoogleProfile> {
    if (query.error) throw new UnauthorizedException('Đăng nhập Google bị huỷ');
    const [savedState, verifier] = (cookie ?? '').split('.');
    if (!query.code || !query.state || !savedState || !verifier || !safeEqual(query.state, savedState)) {
      throw new UnauthorizedException('Phiên đăng nhập Google không hợp lệ');
    }

    const tokenRes = await fetch(this.cfg.google.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: query.code,
        redirect_uri: this.redirectUri,
        client_id: this.cfg.google.clientId,
        client_secret: this.cfg.google.clientSecret,
        code_verifier: verifier,
      }),
    });
    if (!tokenRes.ok) throw new UnauthorizedException('Không đổi được mã đăng nhập Google');
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    if (!access_token) throw new UnauthorizedException('Google không trả access token');

    const infoRes = await fetch(this.cfg.google.userInfoUrl, { headers: { Authorization: `Bearer ${access_token}` } });
    if (!infoRes.ok) throw new UnauthorizedException('Không đọc được thông tin tài khoản Google');
    const info = (await infoRes.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
    // Linking accounts by email is only safe when Google has verified that email.
    if (!info.sub || !info.email || info.email_verified !== true) {
      throw new UnauthorizedException('Email Google chưa được xác minh');
    }
    return { sub: info.sub, email: info.email, name: info.name || info.email.split('@')[0] };
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
