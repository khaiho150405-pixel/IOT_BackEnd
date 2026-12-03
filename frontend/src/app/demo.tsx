import { useEffect, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { useHttp } from '../api/services';
import { Banner } from '../ui';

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
    <Banner tone="info" icon={FlaskConical} role="note" state="demo" testId="demo-banner"
      title="Chế độ demo: thiết bị giả lập"
      detail="ESP32, trợ lý AI và dữ liệu đều là bản mẫu; không điều khiển thiết bị thật."
      detailClassName="hidden sm:inline" />
  );
}
