import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderPage, Login } from './App';
import { takeTokenFromHash, tokenStore, vnd } from './api';

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

afterEach(() => { vi.restoreAllMocks(); sessionStorage.clear(); });

describe('helpers', () => {
  it('formats VND', () => {
    expect(vnd(499000).replace(/\s/g, ' ')).toBe('499.000 đ');
  });

  it('takes the token from the URL fragment and removes it from the address bar', () => {
    const replace = vi.fn();
    const token = takeTokenFromHash({ hash: '#token=abc.def', pathname: '/auth/callback', search: '' } as Location, { replaceState: replace } as unknown as History);
    expect(token).toBe('abc.def');
    expect(replace).toHaveBeenCalledWith(null, '', '/auth/callback');
  });
});

describe('OrderPage', () => {
  const order = { code: 'EDUABCDEFGH', amount: 499000, expiresAt: '', bank: 'MBBank', account: '123', holder: 'EDUPAY', transferNote: 'EDUABCDEFGH', qrUrl: 'https://img.vietqr.io/x.png' };

  it('shows transfer details, then switches to success once the webhook has paid the order', async () => {
    tokenStore.set('t');
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => json({ ...order, status: 'pending' }))
      .mockImplementation(() => json({ ...order, status: 'paid' }));
    render(
      <MemoryRouter initialEntries={['/orders/EDUABCDEFGH']}>
        <Routes><Route path="/orders/:code" element={<OrderPage pollMs={200} />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('EDUABCDEFGH')).toBeTruthy();
    expect(screen.getByAltText(/Mã QR/)).toBeTruthy();
    expect(await screen.findByText('Thanh toán thành công')).toBeTruthy();
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer t' });
  });
});

describe('Login', () => {
  it('shows the server error and offers Google sign-in', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => json({ message: 'Email hoặc mật khẩu không đúng' }, 401));
    render(<MemoryRouter><Login onLogin={() => {}} /></MemoryRouter>);
    expect(screen.getByText('Đăng nhập bằng Google').getAttribute('href')).toBe('/api/auth/google');
    (screen.getByLabelText('Email') as HTMLInputElement).value = 'a@b.vn';
    (screen.getByLabelText('Mật khẩu') as HTMLInputElement).value = 'wrong-pass';
    screen.getByRole('button', { name: 'Đăng nhập' }).click();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Email hoặc mật khẩu không đúng'));
  });
});
