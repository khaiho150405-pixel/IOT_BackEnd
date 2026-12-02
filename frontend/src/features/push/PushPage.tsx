import { useCallback, useEffect, useState } from 'react';
import { useHttp, useSession } from '../../api/services';
import { ApiError } from '../../api/errors';
import { Button, LinkButton, StatusBadge, formatDateTime } from '../../ui';
import { base64UrlToBytes, browserPushEnv, pushSupport, readyRegistration, savedSubscriptionId, saveSubscriptionId } from './push';
import type { PushSupport } from './push';
import './push.css';

interface SubscriptionView { id: string; status: string; createdAt: string; lastSuccessAt: string | null }
type Phase = 'checking' | 'off' | 'on' | 'busy';

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `push-${Date.now()}-${Math.random().toString(36).slice(2)}`);
function permissionNow(): NotificationPermission | 'none' {
  return typeof Notification === 'undefined' ? 'none' : Notification.permission;
}

const SUPPORT_TEXT: Record<Exclude<PushSupport, 'ok'>, string> = {
  'ios-install': 'Trên iPhone/iPad, thông báo chỉ chạy khi mở ứng dụng từ Màn hình chính.',
  unsupported: 'Trình duyệt này không hỗ trợ thông báo đẩy.',
  insecure: 'Thông báo đẩy cần trang mở bằng HTTPS (đã tin cậy chứng chỉ qua trang /trust).',
};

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
      if (!registration) throw new Error('chưa có service worker của ứng dụng. Tải lại trang rồi thử lại.');
      const { publicKey } = await http.get<{ publicKey: string }>('/api/push/public-key');
      const subscription = await registration.pushManager.getSubscription() ??
        await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
      const saved = await http.send<SubscriptionView>('POST', '/api/push/subscriptions', subscription.toJSON(), { key: newKey() });
      saveSubscriptionId(saved.id);
      setView(saved);
      setPhase('on');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.userMessage : `Chưa bật được thông báo: ${(caught as Error).message}`);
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
      setError(caught instanceof ApiError ? caught.userMessage : (caught as Error).message);
      setPhase('on');
    }
  }, [http]);

  const denied = permission === 'denied';
  const state = support !== 'ok' ? support : denied ? 'denied' : phase;
  return (
    <div className="stack push">
      <h2>Thông báo</h2>
      <section className="card stack" aria-labelledby="push-title">
        <div className="push-head">
          <h3 id="push-title">Thông báo trên điện thoại này</h3>
          <span data-testid="push-state" data-state={state}>
            {state === 'on' ? <StatusBadge kind="confirmed" label="Đang bật" /> :
              state === 'checking' || state === 'busy' ? <StatusBadge kind="sending" label="Đang kiểm tra" /> :
                <StatusBadge kind="not-sent" label="Chưa bật" />}
          </span>
        </div>
        <p>Khi có cảnh báo phòng, điện thoại hiện thông báo kể cả khi ứng dụng đang đóng. Màn hình khóa chỉ ghi
          “Có cảnh báo phòng”; chi tiết xem trong ứng dụng.</p>

        {support === 'ios-install' && (
          <div className="push-note" data-testid="push-ios">
            <p><strong>{SUPPORT_TEXT['ios-install']}</strong></p>
            <ol>
              <li>Mở trang này bằng Safari (iOS/iPadOS 16.4 trở lên).</li>
              <li>Bấm nút Chia sẻ, chọn “Thêm vào MH chính”.</li>
              <li>Mở AIoT Smart Room từ biểu tượng trên Màn hình chính, đăng nhập, vào Thêm → Thông báo rồi bấm “Bật thông báo”.</li>
            </ol>
          </div>
        )}
        {(support === 'unsupported' || support === 'insecure') && <p className="push-note" data-testid="push-unsupported">{SUPPORT_TEXT[support]}</p>}
        {support === 'ok' && denied && (
          <p className="push-note" data-testid="push-denied">Bạn đã chặn thông báo cho trang này. Mở cài đặt trang của trình duyệt,
            cho phép Thông báo rồi quay lại bấm “Bật thông báo”.</p>
        )}

        {support === 'ok' && phase !== 'on' && (
          <Button variant="primary" data-testid="push-enable" disabled={phase !== 'off' || denied} onClick={() => { void enable(); }}>
            {phase === 'busy' ? 'Đang bật…' : 'Bật thông báo'}
          </Button>
        )}
        {support === 'ok' && phase === 'on' && (
          <>
            <p className="muted" data-testid="push-since">
              Bật từ {view ? formatDateTime(view.createdAt) : '—'}
              {view?.lastSuccessAt ? ` · gửi được gần nhất ${formatDateTime(view.lastSuccessAt)}` : ' · chưa gửi thông báo nào'}
              {view?.status === 'failing' ? ' · lần gửi trước bị lỗi, sẽ thử lại' : ''}
            </p>
            <Button data-testid="push-disable" onClick={() => { void disable(); }}>Tắt thông báo</Button>
          </>
        )}
        {error && <p className="push-error" role="alert" data-testid="push-error">{error}</p>}
      </section>

      <section className="card stack" aria-labelledby="push-box-title">
        <h3 id="push-box-title">Hộp cảnh báo trong ứng dụng</h3>
        <p>Dù thông báo bị chặn hay điện thoại không hỗ trợ, mọi cảnh báo vẫn có trong ứng dụng.
          Đăng xuất sẽ tắt thông báo của lần đăng nhập đó.</p>
        <LinkButton to="/canh-bao" data-testid="push-alerts-link">Xem cảnh báo</LinkButton>
      </section>
    </div>
  );
}
