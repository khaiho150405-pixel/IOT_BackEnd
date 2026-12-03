import { Lock, SlidersHorizontal } from 'lucide-react';
import { useSession } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { LinkButton } from '../../ui';
import { LedControl } from './LedControl';
import { MusicControl } from './MusicControl';
import { SectionCard } from './SectionCard';
import { TextCommand } from './TextCommand';

/** Grid placement of each card, chosen by the page that lays them out (the room's bento grid). */
export interface ControlLayout {
  led?: string;
  music?: string;
  text?: string;
  guest?: string;
}

/**
 * Lamp, music and typed command of one device, as separate cards (cells of the page's grid).
 * Guests get one card that says how to take control instead, never an empty cell.
 */
export function ControlPanel({ device, layout = {} }: { device: DeviceView; layout?: ControlLayout }) {
  const { signedIn } = useSession();
  if (!signedIn) {
    return (
      <SectionCard titleId="control-guest" title="Điều khiển" icon={SlidersHorizontal} className={layout.guest}
        contentClassName="content-center justify-items-center gap-2 py-2 text-center">
        <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
          <Lock className="size-5" strokeWidth={1.75} />
        </span>
        <p className="font-medium">Bạn đang xem ở chế độ khách (chỉ đọc).</p>
        <p className="text-sm text-muted-foreground">Đăng nhập để bật tắt đèn, phát nhạc và gõ lệnh cho trợ lý.</p>
        <LinkButton to="/dang-nhap" variant="primary" className="mt-2">Đăng nhập để điều khiển</LinkButton>
      </SectionCard>
    );
  }
  return (
    <>
      <LedControl device={device} className={layout.led} />
      <MusicControl device={device} className={layout.music} />
      <TextCommand device={device} className={layout.text} />
    </>
  );
}
