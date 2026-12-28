/** All settings come from environment variables; nothing secret is committed. */
export interface AppConfig {
  mongoUri: string;
  jwtSecret: string;
  jwtTtlSeconds: number;
  appUrl: string; // frontend origin, used for OAuth redirects and CORS
  apiUrl: string; // public URL of this API, used for the OAuth callback
  google: {
    clientId: string;
    clientSecret: string;
    authorizeUrl: string;
    tokenUrl: string;
    userInfoUrl: string;
  };
  sepay: { apiKey: string };
  bank: { name: string; account: string; holder: string };
  orderTtlMinutes: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const jwtSecret = env.JWT_SECRET ?? '';
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }
  return {
    mongoUri: env.MONGODB_URI ?? 'mongodb://localhost:27017/edupay?replicaSet=rs0',
    jwtSecret,
    jwtTtlSeconds: Number(env.JWT_TTL_SECONDS ?? 8 * 3600),
    appUrl: env.APP_URL ?? 'http://localhost:5173',
    apiUrl: env.API_URL ?? 'http://localhost:3000',
    google: {
      clientId: env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
      authorizeUrl: env.GOOGLE_AUTHORIZE_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: env.GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token',
      userInfoUrl: env.GOOGLE_USERINFO_URL ?? 'https://openidconnect.googleapis.com/v1/userinfo',
    },
    sepay: { apiKey: env.SEPAY_API_KEY ?? '' },
    bank: {
      name: env.BANK_NAME ?? 'MBBank',
      account: env.BANK_ACCOUNT ?? '0000000000',
      holder: env.BANK_HOLDER ?? 'EDUPAY',
    },
    orderTtlMinutes: Number(env.ORDER_TTL_MINUTES ?? 30),
  };
}

export const CONFIG = Symbol('CONFIG');
