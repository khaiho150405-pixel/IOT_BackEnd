import { useSession } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { LinkButton } from '../../ui';
import { LedControl } from './LedControl';
import { MusicControl } from './MusicControl';
import { TextCommand } from './TextCommand';

/** Lamp, music and typed command of one device. Guests get the way to sign in instead. */
export function ControlPanel({ device }: { device: DeviceView }) {
  const { signedIn } = useSession();
  if (!signedIn) {
    return (
      <section className="card stack" aria-labelledby="control-guest">
        <h2 id="control-guest">Điều khiển</h2>
        <p className="muted">Bạn đang xem ở chế độ khách (chỉ đọc).</p>
        <LinkButton to="/dang-nhap" variant="primary">Đăng nhập để điều khiển</LinkButton>
      </section>
    );
  }
  return (
    <div className="stack">
      <LedControl device={device} />
      <MusicControl device={device} />
      <TextCommand device={device} />
    </div>
  );
}
