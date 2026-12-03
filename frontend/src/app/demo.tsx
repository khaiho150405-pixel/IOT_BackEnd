import { useEffect, useState } from 'react';
import { useHttp } from '../api/services';

/**
 * `npm run demo` (scripts/demo.mjs): the backend says so in GET /api/public/mode. The demo account
 * exists only in the demo database (README.md, "Web app"); never on the real system.
 */
export const DEMO_ACCOUNT = { username: 'demo', password: 'demo1234' };

export function useDemoMode(): boolean {
  const http = useHttp();
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    let cancelled = false;
    http.get<{ demo?: boolean }>('/api/public/mode', { auth: false })
      .then(mode => { if (!cancelled) setDemo(mode?.demo === true); })
      .catch(() => { /* older backend or offline: not a demo */ });
    return () => { cancelled = true; };
  }, [http]);
  return demo;
}

export function DemoBanner() {
  if (!useDemoMode()) return null;
  return (
    <div className="banner" role="note" data-state="demo" data-testid="demo-banner">
      Chế độ demo: thiết bị giả lập
      <small>ESP32, trợ lý AI và dữ liệu đều là bản mẫu; không điều khiển thiết bị thật.</small>
    </div>
  );
}
