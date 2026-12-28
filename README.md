# EduPay

[![CI](https://github.com/long1511/EduPay/actions/workflows/ci.yml/badge.svg)](https://github.com/long1511/EduPay/actions/workflows/ci.yml)

Online course platform: instructors publish courses, students sign in (password or **Google OAuth2**), buy a
course by **bank transfer**, and get access as soon as the bank notifies the platform through a
**SePay webhook**. **NestJS + MongoDB** backend, **React + TypeScript** frontend.

```
React (Vite) ──/api──▶ NestJS ──▶ MongoDB (replica set: transactions)
                          ▲
   Google OAuth2 ◀──▶     │  POST /api/payments/sepay/webhook  (bank transfer received)
                       SePay
```

## Features

**Auth**
- Email + password (bcrypt), JWT access tokens (HS256 only).
- **Google OAuth 2.0 authorization code flow with PKCE**. The random `state` and the code verifier live in a
  short-lived httpOnly cookie, never in the URL. The callback checks `state`, exchanges the code with the
  client secret and verifier, and reads the profile. An account is only linked by email when Google says
  the email is verified. The app's token is handed to the SPA in the URL fragment, so it never reaches
  server logs.
- Roles `student` / `instructor` / `admin` via a global guard (`@Public()` and `@Roles()`). The role is
  read from the database on each request, so a demoted user loses access at once. Instructors can only
  edit their own courses.
- `ValidationPipe` with `whitelist` + `forbidNonWhitelisted`: an extra `"role": "admin"` in a request is
  rejected, not stored. Login and register are rate limited (5/min). Helmet headers are on.

**Courses:** draft → published, Vietnamese slugs, full-text search (MongoDB text index, title weighted),
pagination.

**Payments (bank transfer + SePay)**
- `POST /api/orders` returns bank details, amount, a VietQR image and a unique transfer note (`EDUXXXXXXXX`).
  Clicking "buy" twice returns the same pending order. The price is copied onto the order.
- `POST /api/payments/sepay/webhook` is authenticated with `Authorization: Apikey …` (constant-time compare).
  It finds the order code in the transfer note, then in one **MongoDB transaction**:
  1. records the event (unique provider id, so a redelivery is a no-op);
  2. checks the amount;
  3. marks the order paid;
  4. enrolls the student (unique `user + course` index).

  Concurrent notifications for one order produce exactly one enrollment. Wrong amounts, unknown codes and
  outgoing transfers are recorded but change nothing.
- **Background job** (`@nestjs/schedule`, every minute): pending orders past their deadline become `expired`.
  A transfer that arrives late still enrolls the student, because the money was received.

**Frontend:** catalogue with search, course page, payment page with the QR code that polls until the
webhook has confirmed the order, "my courses", and password or Google sign-in.

## Run

```bash
export JWT_SECRET=$(openssl rand -hex 32) SEPAY_API_KEY=change-me
# optional: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (redirect URI: $API_URL/api/auth/google/callback)
docker compose up -d --build       # http://localhost:8080
```

## Tests and CI

Backend (Jest + Supertest, 19 tests) runs against a real MongoDB replica set: in-memory locally,
`mongo:7` in CI. It covers:
- registration and login, including duplicate email, wrong password, mass assignment, rate limit, and a
  demoted user;
- course permissions and search;
- the payment webhook: happy path, redelivery, three racing notifications → one enrollment, wrong amount,
  unknown code, outgoing transfer, bad API key, other users' orders, expiry job with a late payment, and
  price snapshot;
- **Google OAuth against a fake provider:** PKCE and state, account linking, forged state, missing cookie,
  bad code, unverified email.

Frontend: Vitest + Testing Library (4 tests: payment polling, login errors, token from the URL fragment).

GitHub Actions: typecheck, test and build for both apps, then `docker compose up` and `scripts/smoke.sh`.
The smoke test goes through nginx: register → instructor publishes a course → student orders → SePay
webhook → enrolled.
