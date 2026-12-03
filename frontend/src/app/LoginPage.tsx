import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api/errors';
import { useHttp, useSession } from '../api/services';
import { Button } from '../ui';
import { Card, CardContent, CardDescription, CardHeader } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { DEMO_ACCOUNT, useDemoMode } from './demo';

/** Only same-app paths are honoured, so a crafted ?next= cannot send the user elsewhere. */
function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

export function LoginPage() {
  const { signedIn, session } = useSession();
  const http = useHttp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const demo = useDemoMode();

  useEffect(() => {
    let cancelled = false;
    http.get<{ setupRequired?: boolean }>('/api/auth/status', { auth: false })
      .then(status => { if (!cancelled) setSetupRequired(!!status?.setupRequired); })
      .catch(() => { /* the form still works without the hint */ });
    return () => { cancelled = true; };
  }, [http]);

  if (signedIn) return <Navigate to={safeNext(params.get('next'))} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await session.login(username.trim(), password);
      navigate(safeNext(params.get('next')), { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.userMessage : 'Không đăng nhập được. Thử lại sau.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page mx-auto w-full max-w-[420px] md:mt-12" data-testid="login-card">
      <Card>
        <CardHeader>
          <h2>Đăng nhập</h2>
          <CardDescription>Dùng tài khoản trong nhà để điều khiển thiết bị.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {setupRequired && (
            <p className="rounded-md bg-muted px-3 py-2 text-sm">Chưa có tài khoản chủ nhà. Tạo tài khoản trên máy đang chạy backend rồi quay lại đây.</p>
          )}
          {demo && (
            <p className="rounded-md bg-accent px-3 py-2 text-sm" data-testid="demo-account">
              Chế độ demo: đăng nhập bằng tài khoản <strong>{DEMO_ACCOUNT.username}</strong>, mật khẩu <strong>{DEMO_ACCOUNT.password}</strong>.
            </p>
          )}
          <form className="grid gap-4" onSubmit={e => { void submit(e); }} aria-describedby={error ? 'login-error' : undefined}>
            <div className="grid gap-2">
              <Label htmlFor="login-user">Tên đăng nhập</Label>
              <Input id="login-user" autoComplete="username" autoCapitalize="none" required
                maxLength={32} value={username} onChange={e => setUsername(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="login-pass">Mật khẩu</Label>
              <Input id="login-pass" type="password" autoComplete="current-password" required
                maxLength={128} value={password} onChange={e => setPassword(e.target.value)} />
            </div>
            {error && <p id="login-error" className="text-sm font-medium text-destructive" role="alert">{error}</p>}
            <Button type="submit" variant="primary" block disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
