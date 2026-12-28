import { FormEvent, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, Course, OrderInfo, User, api, takeTokenFromHash, tokenStore, vnd } from './api';

function useMe() {
  const [me, setMe] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!tokenStore.get()) { setReady(true); return; }
    api<User>('/auth/me').then(setMe).catch(() => setMe(null)).finally(() => setReady(true));
  }, []);
  return { me, setMe, ready };
}

export function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [params] = useSearchParams();
  const [error, setError] = useState(params.get('error') ?? '');
  const navigate = useNavigate();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const res = await api<{ token: string; user: User }>('/auth/login', {
        method: 'POST', body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
      });
      tokenStore.set(res.token);
      onLogin(res.user);
      navigate('/');
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>Đăng nhập</h1>
      <label>Email <input name="email" type="email" required autoComplete="email" /></label>
      <label>Mật khẩu <input name="password" type="password" required autoComplete="current-password" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit">Đăng nhập</button>
      <a className="button google" href="/api/auth/google">Đăng nhập bằng Google</a>
    </form>
  );
}

export function AuthCallback({ onLogin }: { onLogin: (u: User) => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    const token = takeTokenFromHash(window.location, window.history);
    if (!token) { navigate('/login?error=Thiếu token'); return; }
    tokenStore.set(token);
    api<User>('/auth/me').then((u) => { onLogin(u); navigate('/'); }).catch(() => navigate('/login'));
  }, [navigate, onLogin]);
  return <p>Đang đăng nhập…</p>;
}

function Catalog() {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Course[]>([]);
  const load = (query = '') => api<{ items: Course[] }>(`/courses?q=${encodeURIComponent(query)}`).then((r) => setItems(r.items));
  useEffect(() => { void load(); }, []);
  return (
    <>
      <form className="search" onSubmit={(e) => { e.preventDefault(); void load(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm khoá học" aria-label="Tìm khoá học" />
        <button type="submit">Tìm</button>
      </form>
      <div className="grid">
        {items.map((c) => (
          <Link key={c._id} to={`/courses/${c.slug}`} className="card course">
            <h3>{c.title}</h3>
            <p>{c.description}</p>
            <b>{vnd(c.price)}</b>
          </Link>
        ))}
        {!items.length && <p>Chưa có khoá học.</p>}
      </div>
    </>
  );
}

function CourseDetail({ me }: { me: User | null }) {
  const { slug } = useParams();
  const [course, setCourse] = useState<Course | null>(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  useEffect(() => { api<Course>(`/courses/${slug}`).then(setCourse).catch((e) => setError(e.message)); }, [slug]);
  async function buy() {
    if (!me) { navigate('/login'); return; }
    try {
      const order = await api<OrderInfo>('/orders', { method: 'POST', body: JSON.stringify({ courseId: course!._id }) });
      navigate(`/orders/${order.code}`);
    } catch (e) { setError((e as ApiError).message); }
  }
  if (error) return <p className="error">{error}</p>;
  if (!course) return <p>Đang tải…</p>;
  return (
    <div className="card">
      <h1>{course.title}</h1>
      <p>Giảng viên: {course.instructor?.name}</p>
      <p>{course.description}</p>
      <p className="price">{vnd(course.price)}</p>
      <button onClick={buy}>Mua khoá học</button>
    </div>
  );
}

/** Shows transfer details and polls until the bank webhook marks the order paid. */
export function OrderPage({ pollMs = 5000 }: { pollMs?: number }) {
  const { code } = useParams();
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      try {
        const o = await api<OrderInfo>(`/orders/${code}`);
        if (stopped) return;
        setOrder(o);
        if (o.status === 'pending') timer = setTimeout(tick, pollMs);
      } catch (e) { setError((e as Error).message); }
    };
    void tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [code, pollMs]);
  if (error) return <p className="error">{error}</p>;
  if (!order) return <p>Đang tải…</p>;
  if (order.status === 'paid') return <div className="card"><h1>Thanh toán thành công</h1><Link to="/me/courses">Vào khoá học của tôi</Link></div>;
  if (order.status === 'expired') return <div className="card"><h1>Đơn đã hết hạn</h1><p>Nếu bạn đã chuyển khoản, khoá học vẫn sẽ được mở khi tiền về.</p></div>;
  return (
    <div className="card pay">
      <h1>Chuyển khoản để hoàn tất</h1>
      <img src={order.qrUrl} alt={`Mã QR chuyển ${vnd(order.amount)}`} width={240} height={240} />
      <dl>
        <dt>Ngân hàng</dt><dd>{order.bank}</dd>
        <dt>Số tài khoản</dt><dd>{order.account}</dd>
        <dt>Chủ tài khoản</dt><dd>{order.holder}</dd>
        <dt>Số tiền</dt><dd>{vnd(order.amount)}</dd>
        <dt>Nội dung</dt><dd><b>{order.transferNote}</b></dd>
      </dl>
      <p className="muted">Đang chờ ngân hàng xác nhận…</p>
    </div>
  );
}

function MyCourses() {
  const [items, setItems] = useState<{ _id: string; course: { title: string; slug: string } }[]>([]);
  useEffect(() => { api<typeof items>('/me/courses').then(setItems); }, []);
  return (
    <div className="card">
      <h1>Khoá học của tôi</h1>
      <ul>{items.map((e) => <li key={e._id}>{e.course.title}</li>)}</ul>
      {!items.length && <p>Bạn chưa có khoá học nào.</p>}
    </div>
  );
}

export default function App() {
  const { me, setMe, ready } = useMe();
  if (!ready) return null;
  return (
    <>
      <header>
        <Link to="/" className="brand">EduPay</Link>
        {me ? (
          <>
            <Link to="/me/courses">Khoá học của tôi</Link>
            <span className="muted">{me.name}</span>
            <button className="link" onClick={() => { tokenStore.clear(); setMe(null); }}>Đăng xuất</button>
          </>
        ) : <Link to="/login">Đăng nhập</Link>}
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Catalog />} />
          <Route path="/login" element={<Login onLogin={setMe} />} />
          <Route path="/auth/callback" element={<AuthCallback onLogin={setMe} />} />
          <Route path="/courses/:slug" element={<CourseDetail me={me} />} />
          <Route path="/orders/:code" element={me ? <OrderPage /> : <Navigate to="/login" />} />
          <Route path="/me/courses" element={me ? <MyCourses /> : <Navigate to="/login" />} />
        </Routes>
      </main>
    </>
  );
}
