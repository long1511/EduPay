import express from 'express';
import { AddressInfo } from 'node:net';
import { Server } from 'node:http';
import { TestApp, startApp, stopReplSet } from './helpers';

/** A tiny fake Google: token and userinfo endpoints. */
let provider: Server;
let base = '';
let profile: Record<string, unknown> = {};
let lastTokenRequest: Record<string, string> = {};

beforeAll(async () => {
  const fake = express();
  fake.use(express.urlencoded({ extended: false }));
  fake.post('/token', (req, res) => {
    lastTokenRequest = req.body;
    if (req.body.code !== 'good-code') return res.status(400).json({ error: 'invalid_grant' });
    res.json({ access_token: 'fake-access-token', token_type: 'Bearer' });
  });
  fake.get('/userinfo', (req, res) => {
    if (req.headers.authorization !== 'Bearer fake-access-token') return res.sendStatus(401);
    res.json(profile);
  });
  await new Promise<void>((resolve) => {
    provider = fake.listen(0, () => resolve());
  });
  base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => provider.close(r));
  await stopReplSet();
});

async function app(): Promise<TestApp> {
  return startApp({
    GOOGLE_CLIENT_ID: 'client-123',
    GOOGLE_CLIENT_SECRET: 'secret-456',
    GOOGLE_AUTHORIZE_URL: `${base}/authorize`,
    GOOGLE_TOKEN_URL: `${base}/token`,
    GOOGLE_USERINFO_URL: `${base}/userinfo`,
  });
}

async function startFlow(t: TestApp) {
  const res = await t.http().get('/api/auth/google').expect(302);
  const url = new URL(res.headers.location);
  const cookie = (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  return { url, cookie, state: url.searchParams.get('state')! };
}

describe('Google OAuth2 (authorization code + PKCE)', () => {
  it('redirects with state and PKCE, then signs the user in', async () => {
    const t = await app();
    try {
      profile = { sub: 'g-1', email: 'hoc.vien@gmail.com', email_verified: true, name: 'Học Viên' };
      const { url, cookie, state } = await startFlow(t);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('redirect_uri')).toBe('http://api.test/api/auth/google/callback');
      expect(cookie).toMatch(/^edupay_oauth=/);
      expect(url.toString()).not.toContain(cookie.split('.')[1]); // the PKCE verifier never appears in the URL

      const cb = await t.http().get(`/api/auth/google/callback?code=good-code&state=${state}`).set('Cookie', cookie).expect(302);
      expect(cb.headers.location).toMatch(/^http:\/\/app\.test\/auth\/callback#token=/);
      expect(lastTokenRequest.code_verifier).toBeTruthy();
      expect(lastTokenRequest.client_secret).toBe('secret-456');

      const token = decodeURIComponent(cb.headers.location.split('#token=')[1]);
      const me = await t.http().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
      expect(me.body).toMatchObject({ email: 'hoc.vien@gmail.com', name: 'Học Viên', role: 'student' });
    } finally {
      await t.stop();
    }
  });

  it('links Google to an existing password account with the same verified email', async () => {
    const t = await app();
    try {
      await t.http().post('/api/auth/register').send({ email: 'link@gmail.com', name: 'Link', password: 'password123' }).expect(201);
      profile = { sub: 'g-2', email: 'link@gmail.com', email_verified: true, name: 'Link' };
      const { cookie, state } = await startFlow(t);
      const cb = await t.http().get(`/api/auth/google/callback?code=good-code&state=${state}`).set('Cookie', cookie).expect(302);
      const token = decodeURIComponent(cb.headers.location.split('#token=')[1]);
      const reg = await t.http().post('/api/auth/login').send({ email: 'link@gmail.com', password: 'password123' }).expect(200);
      const viaGoogle = await t.http().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
      expect(viaGoogle.body.id).toBe(reg.body.user.id);
    } finally {
      await t.stop();
    }
  });

  it('rejects a forged state, a missing cookie, a bad code and an unverified email', async () => {
    const t = await app();
    try {
      profile = { sub: 'g-3', email: 'x@gmail.com', email_verified: true, name: 'X' };
      const { cookie, state } = await startFlow(t);
      const fail = (res: { headers: Record<string, string> }) => expect(res.headers.location).toMatch(/^http:\/\/app\.test\/login\?error=/);

      fail(await t.http().get(`/api/auth/google/callback?code=good-code&state=forged`).set('Cookie', cookie).expect(302));
      fail(await t.http().get(`/api/auth/google/callback?code=good-code&state=${state}`).expect(302));
      fail(await t.http().get(`/api/auth/google/callback?code=bad-code&state=${state}`).set('Cookie', cookie).expect(302));

      profile = { sub: 'g-4', email: 'unverified@gmail.com', email_verified: false, name: 'U' };
      const second = await startFlow(t);
      fail(await t.http().get(`/api/auth/google/callback?code=good-code&state=${second.state}`).set('Cookie', second.cookie).expect(302));
    } finally {
      await t.stop();
    }
  });

  it('is disabled when no client id is configured', async () => {
    const t = await startApp();
    try {
      await t.http().get('/api/auth/google').expect(404);
    } finally {
      await t.stop();
    }
  });
});
