import { useCallback, useEffect, useState } from 'react';
import { AudioLines, Music, Play, Square } from 'lucide-react';
import { useConnection, useHttp } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { useCommand } from '../../api/useCommand';
import { Button, ScreenState } from '../../ui';
import { CommandStatus } from './CommandStatus';
import { controlLock } from './lock';
import { SectionCard } from './SectionCard';

interface Track { id: string; title: string }
interface TrackList { tracks: Track[]; playing: DeviceView['playing'] }

/**
 * Local music on the board. "Dừng" acts on the playback that is running now (the snapshot's
 * playbackId), so a late click on an old screen cannot cut a newer song.
 */
export function MusicControl({ device, className }: { device: DeviceView; className?: string }) {
  const http = useHttp();
  const connection = useConnection();
  const command = useCommand<unknown>(http);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // After a play was accepted the snapshot needs up to a second to say "playing": keep the list shut meanwhile.
  const [started, setStarted] = useState(false);
  const playing = device.playing ?? null;
  const sending = command.state === 'sending';
  const lock = sending ? null : controlLock(connection, device);
  const base = `/api/devices/${encodeURIComponent(device.id)}/music`;

  const load = useCallback(async () => {
    try {
      setTracks((await http.get<TrackList>(`${base}/tracks`)).tracks);
      setLoadFailed(false);
    } catch { setLoadFailed(true); }
  }, [http, base]);
  useEffect(() => { void load(); }, [load]);

  const play = async (track: Track) => {
    const done = await command.run({
      path: `${base}/play`, body: { trackId: track.id },
      reconcile: async () => (await http.get<TrackList>(`${base}/tracks`)).playing?.trackId === track.id,
    });
    if (done.state === 'confirmed') setStarted(true);
  };
  useEffect(() => {
    if (!started) return;
    const timer = setTimeout(() => setStarted(false), 3000);
    return () => clearTimeout(timer);
  }, [started]);
  const stop = () => command.run({
    path: `${base}/stop`, body: playing?.playbackId ? { playbackId: playing.playbackId } : {},
    reconcile: async () => (await http.get<TrackList>(`${base}/tracks`)).playing === null,
  });

  const stopLock = connection.server !== 'online' ? lock : connection.device.state !== 'online' ? lock : null;
  return (
    <SectionCard titleId="music-title" title="Nhạc" icon={Music} className={className}
      action={(
        <Button
          data-testid="music-stop" variant="danger" size="sm" disabled={!playing || !!stopLock || sending}
          onClick={() => { void stop(); }}
        >
          <Square aria-hidden="true" />
          Dừng nhạc
        </Button>
      )}>
      {playing && (
        <p className="flex items-center gap-2 rounded-md bg-accent px-3 py-2 text-sm text-accent-foreground" data-testid="music-now">
          <AudioLines aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          <span>Đang phát: <strong>{playing.title ?? 'bài do trợ lý chọn'}</strong></span>
        </p>
      )}
      {lock && !playing && <p className="text-sm text-muted-foreground" data-testid="music-lock">{lock}</p>}
      <CommandStatus state={command.state} error={command.error} testId="music-state" what="lệnh nhạc" />
      {tracks === null ? (
        loadFailed ? (
          <ScreenState kind="disconnected" title="Chưa tải được danh sách bài" hint="Thử lại khi có kết nối.">
            <Button onClick={() => { void load(); }}>Tải lại</Button>
          </ScreenState>
        ) : <ScreenState kind="loading" title="Đang tải danh sách bài…" />
      ) : tracks.length === 0 ? (
        <ScreenState kind="empty" title="Chưa có bài nhạc" hint="Thêm bài vào thư mục nhạc của máy chủ." />
      ) : (
        <ul className="grid gap-2" aria-label="Danh sách bài">
          {tracks.map(track => {
            const current = playing?.trackId === track.id;
            const Icon = current ? AudioLines : Play;
            return (
              <li key={track.id}>
                <Button
                  data-testid={`track-${track.id}`} block variant={current ? 'primary' : 'secondary'}
                  className="h-auto justify-start py-2 text-left"
                  disabled={!!lock || sending || started || !!playing} aria-pressed={current}
                  onClick={() => { void play(track); }}
                >
                  <Icon aria-hidden="true" />
                  <span className="min-w-0">{current ? 'Đang phát' : 'Phát'}: {track.title}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
