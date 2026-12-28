export interface User { id: string; email: string; name: string; role: 'student' | 'instructor' | 'admin' }
export interface Course { _id: string; title: string; slug: string; price: number; description: string; instructor?: { name: string } }
export interface OrderInfo {
  code: string; status: 'pending' | 'paid' | 'expired'; amount: number; expiresAt: string;
  bank: string; account: string; holder: string; transferNote: string; qrUrl: string;
}

const KEY = 'edupay.token';

export const tokenStore = {
  get: (): string | null => { try { return sessionStorage.getItem(KEY); } catch { return null; } },
  set: (t: string) => { try { sessionStorage.setItem(KEY, t); } catch { /* storage blocked */ } },
  clear: () => { try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } },
};

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
  });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) tokenStore.clear();
    const msg = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
    throw new ApiError(res.status, msg || 'Có lỗi xảy ra');
  }
  return body as T;
}

export const vnd = (n: number) => new Intl.NumberFormat('vi-VN').format(n) + ' đ';

/** Reads "#token=..." left by the Google callback and removes it from the address bar. */
export function takeTokenFromHash(location: Location, history: History): string | null {
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  if (token) history.replaceState(null, '', location.pathname + location.search);
  return token;
}
