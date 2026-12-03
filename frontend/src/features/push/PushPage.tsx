import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Bell, BellOff, ChevronDown, CircleAlert, Info, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/errors';
import { useHttp, useSession } from '../../api/services';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../../components/ui/card';
import { StatusBadge, formatDateTime } from '../../ui';
import type { StatusKind } from '../../ui';
import { base64UrlToBytes, browserPushEnv, pushSupport, readyRegistration, savedSubscriptionId, saveSubscriptionId } from './push';
import type { PushSupport } from './push';

interface SubscriptionView { id: string; status: string; createdAt: string; lastSuccessAt: string | null }
type Phase = 'checking' | 'off' | 'on' | 'busy';

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `push-${Date.now()}-${Math.random().toString(36).slice(2)}`);
function permissionNow(): NotificationPermission | 'none' {
  return typeof Notification === 'undefined' ? 'none' : Notification.permission;
}

const SUPPORT_TEXT: Record<Exclude<PushSupport, 'ok'>, string> = {
  'ios-install': 'Trên iPhone/iPad, thông báo chỉ chạy khi mở ứng dụng từ Màn hình chính.',
  unsupported: 'Trình duyệt này không hỗ trợ thông báo đẩy.',
  insecure: 'Mở trang bằng HTTPS và tin cậy chứng chỉ qua trang /trust để bật thông báo.',
};

const PUSH_STATES: Record<Phase | Exclude<PushSupport, 'ok'> | 'denied', { kind: StatusKind; label: string }> = {
  on: { kind: 'confirmed', label: 'Đã bật' },
  off: { kind: 'not-sent', label: 'Chưa bật' },
  checking: { kind: 'sending', label: 'Đang kiểm tra' },
  busy: { kind: 'sending', label: 'Đang xử lý' },
  denied: { kind: 'failed', label: 'Bị chặn' },
  insecure: { kind: 'unconfirmed', label: 'Cần HTTPS' },
  'ios-install': { kind: 'unconfirmed', label: 'Cần thêm vào Màn hình chính' },
  unsupported: { kind: 'unknown', label: 'Không hỗ trợ' },
};

function AppleDeviceGuide({ needsInstall }: { needsInstall: boolean }) {
  return (
    <details className="group rounded-lg border bg-muted px-4" data-testid={needsInstall ? 'push-ios' : undefined}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <Smartphone aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="flex-1">Hướng dẫn trên iPhone/iPad</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" strokeWidth={1.75} />
      </summary>
      <ol className="grid list-decimal gap-1 pb-4 pl-5 text-sm text-muted-foreground">
        <li>Mở trang bằng Safari trên iOS/iPadOS 16.4 trở lên.</li>
        <li>Mở menu Chia sẻ rồi chọn “Thêm vào MH chính”.</li>
        <li>Mở ứng dụng từ Màn hình chính. Đăng nhập và chọn Thêm → Thông báo → Bật thông báo.</li>
      </ol>
    </details>
  );
}

/** PS: "Bật thông báo" cho điện thoại này. Bị từ chối hoặc không hỗ trợ thì hộp cảnh báo trong app vẫn dùng được. */
export function PushPage() {
  const http = useHttp();
  const { signedIn, session } = useSession();
  const [support] = useState<PushSupport>(() => pushSupport(browserPushEnv()));
  const [permission, setPermission] = useState(permissionNow);
  const [phase, setPhase] = useState<Phase>('checking');
  const [view, setView] = useState<SubscriptionView | null>(null);
  const [error, setError] = useState<string | null>(null);

  // State on the server of the id this browser remembers (a logout or a 410 may have removed it).
  useEffect(() => {
    let alive = true;
    void (async () => {
      const id = savedSubscriptionId();
      if (support !== 'ok' || !id) { if (alive) setPhase('off'); return; }
      try {
        const current = await http.get<SubscriptionView>(`/api/push/subscriptions/${encodeURIComponent(id)}`);
        if (alive) { setView(current); setPhase('on'); }
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 404) saveSubscriptionId(null);
        if (alive) setPhase('off');
      }
    })();
    return () => { alive = false; };
  }, [http, support]);

  // Logout while this page is open: the server already removed the subscription; drop the browser's too.
  // Runs when signedIn changes and on unmount (the route needs a sign-in, so a logout usually unmounts this page).
  useEffect(() => {
    const dropBrowserSubscription = () => {
      saveSubscriptionId(null);
      void readyRegistration(1000).then(registration => registration?.pushManager.getSubscription())
        .then(subscription => subscription?.unsubscribe()).catch(() => undefined);
    };
    return () => { if (signedIn && !session.getState().user) dropBrowserSubscription(); };
  }, [signedIn, session]);

  const enable = useCallback(async () => {
    setError(null);
    setPhase('busy');
    try {
      const answer = await Notification.requestPermission();
      setPermission(answer);
      if (answer !== 'granted') { setPhase('off'); return; }
      const registration = await readyRegistration();
      if (!registration) {
        setError('Ứng dụng chưa sẵn sàng nhận thông báo. Tải lại trang rồi thử lại.');
        setPhase('off');
        return;
      }
      const { publicKey } = await http.get<{ publicKey: string }>('/api/push/public-key');
      const subscription = await registration.pushManager.getSubscription() ??
        await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
      const saved = await http.send<SubscriptionView>('POST', '/api/push/subscriptions', subscription.toJSON(), { key: newKey() });
      saveSubscriptionId(saved.id);
      setView(saved);
      setPhase('on');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.userMessage : 'Trình duyệt chưa bật được thông báo. Tải lại trang rồi thử lại.');
      setPhase('off');
    }
  }, [http]);

  const disable = useCallback(async () => {
    setError(null);
    setPhase('busy');
    const id = savedSubscriptionId();
    try {
      if (id) {
        await http.send('DELETE', `/api/push/subscriptions/${encodeURIComponent(id)}`, undefined, { key: newKey() })
          .catch((caught: unknown) => { if (!(caught instanceof ApiError && caught.status === 404)) throw caught; });
      }
      const registration = await readyRegistration(1000);
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
      saveSubscriptionId(null);
      setView(null);
      setPhase('off');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.userMessage : 'Trình duyệt chưa tắt được thông báo. Thử lại sau.');
      setPhase('on');
    }
  }, [http]);

  const denied = permission === 'denied';
  const state = support !== 'ok' ? support : denied ? 'denied' : phase;
  return (
    <div className="grid min-w-0 gap-4">
      <h2 className="text-xl font-semibold tracking-tight md:text-2xl">Thông báo</h2>
      <section aria-labelledby="push-title">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle><h3 id="push-title">Thông báo trên thiết bị này</h3></CardTitle>
              <span role="status" data-testid="push-state" data-state={state}>
                <StatusBadge {...PUSH_STATES[state]} className="max-w-full whitespace-normal" />
              </span>
            </div>
            <CardDescription className="max-w-2xl">
              Khi có cảnh báo phòng, thiết bị nhận thông báo kể cả khi ứng dụng đang đóng. Màn hình khóa hiện “Có cảnh báo phòng”. Xem chi tiết trong ứng dụng.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {support !== 'ok' && (
              <Alert role="note" variant="warning" data-testid={support === 'ios-install' ? undefined : 'push-unsupported'}>
                <Info aria-hidden="true" />
                <AlertDescription>{SUPPORT_TEXT[support]}</AlertDescription>
              </Alert>
            )}
            {support === 'ok' && denied && (
              <Alert variant="warning" data-testid="push-denied">
                <BellOff aria-hidden="true" />
                <AlertTitle>Thông báo đã bị chặn</AlertTitle>
                <AlertDescription>Mở cài đặt trang trong trình duyệt, cho phép thông báo rồi quay lại bấm “Bật thông báo”.</AlertDescription>
              </Alert>
            )}
            {support === 'ok' && phase === 'on' && (
              <p className="text-sm text-muted-foreground tabular-nums" data-testid="push-since">
                Bật từ {view ? formatDateTime(view.createdAt) : '—'}
                {view?.lastSuccessAt ? ` · gửi được gần nhất ${formatDateTime(view.lastSuccessAt)}` : ' · chưa gửi thông báo nào'}
                {view?.status === 'failing' ? ' · lần gửi trước bị lỗi, sẽ thử lại' : ''}
              </p>
            )}
            {error && (
              <Alert variant="destructive" data-testid="push-error">
                <CircleAlert aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {support === 'ok' && (
              <div>
                {phase === 'on' ? (
                  <Button type="button" variant="outline" data-testid="push-disable" onClick={() => { void disable(); }}>
                    <BellOff aria-hidden="true" strokeWidth={1.75} />
                    Tắt thông báo
                  </Button>
                ) : (
                  <Button type="button" data-testid="push-enable" disabled={phase !== 'off' || denied} onClick={() => { void enable(); }}>
                    <Bell aria-hidden="true" strokeWidth={1.75} />
                    {phase === 'busy' ? 'Đang xử lý…' : 'Bật thông báo'}
                  </Button>
                )}
              </div>
            )}
            <AppleDeviceGuide needsInstall={support === 'ios-install'} />
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="push-box-title">
        <Card>
          <CardHeader>
            <CardTitle><h3 id="push-box-title">Hộp cảnh báo trong ứng dụng</h3></CardTitle>
            <CardDescription className="max-w-2xl">
              Ứng dụng lưu cảnh báo kể cả khi thông báo đẩy bị chặn. Khi đăng xuất, thiết bị ngừng nhận thông báo cho phiên đó.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button variant="outline" asChild>
              <Link to="/canh-bao" data-testid="push-alerts-link">
                Xem cảnh báo <ArrowRight aria-hidden="true" strokeWidth={1.75} />
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </section>
    </div>
  );
}
