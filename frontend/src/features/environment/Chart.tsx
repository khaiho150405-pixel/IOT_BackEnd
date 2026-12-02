import { useId } from 'react';
import { formatNumber } from '../../ui';
import type { HistoryPoint, Quantity } from './series';
import { QUANTITY, axisBounds, gaps, segments } from './series';

const W = 340, H = 190;
const PAD = { left: 40, right: 10, top: 12, bottom: 28 };
const dayTime = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const hourTime = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
const dayOnly = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit' });

interface Props {
  quantity: Quantity;
  points: HistoryPoint[];
  bucketMinutes: number;
  from: number;
  to: number;
  /** Alert limits drawn as dashed lines (undefined: none). */
  limits?: { low: number; high: number };
  long: boolean;
}

/**
 * Hand-written SVG (no chart library): the average line, the min–max band, the alert limits and a
 * hatched area where there are no samples. Lines break at gaps instead of bridging them.
 */
export function Chart({ quantity, points, bucketMinutes, from, to, limits, long }: Props) {
  const q = QUANTITY[quantity];
  const id = useId();
  const step = bucketMinutes * 60_000;
  const values = points.flatMap(p => [p[q.min] as number, p[q.max] as number]);
  const [low, high] = axisBounds(limits ? [...values, limits.low, limits.high] : values, quantity === 'temperature' ? 5 : 10);
  const x = (at: number) => PAD.left + ((at - from) / (to - from)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - low) / (high - low)) * (H - PAD.top - PAD.bottom);
  const mid = (p: HistoryPoint) => Date.parse(p.at) + step / 2;
  const parts = segments(points, bucketMinutes);
  const holes = gaps(points, bucketMinutes, from, to);
  const ticks = [low, (low + high) / 2, high];
  // Both ends carry the date (24 h ago and now share the clock time); the middle label is the hour or the day.
  const edgeLabel = (at: number) => dayTime.format(new Date(at));
  const middle = (from + to) / 2;

  return (
    <svg className="env-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t ${id}-d`}
      data-testid={`chart-${quantity}`} data-points={points.length} data-segments={parts.length}>
      <title id={`${id}-t`}>{`Biểu đồ ${q.label.toLowerCase()} (${q.unit})`}</title>
      <desc id={`${id}-d`}>
        {`${points.length} điểm trung bình, ${Math.max(0, parts.length - 1)} khoảng trống giữa các đoạn có dữ liệu. Bảng số bên dưới có cùng các điểm.`}
      </desc>
      <defs>
        <pattern id={`${id}-hatch`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" className="env-hatch" />
        </pattern>
      </defs>
      {ticks.map(v => (
        <g key={v}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="env-grid" />
          <text x={PAD.left - 4} y={y(v) + 4} textAnchor="end" className="env-axis">{formatNumber(v, '', 0).trim()}</text>
        </g>
      ))}
      <text x={4} y={PAD.top + 4} className="env-axis">{q.unit}</text>
      {holes.map(g => (
        <rect key={g.from} data-gap="" x={x(g.from)} y={PAD.top} width={Math.max(1, x(g.to) - x(g.from))}
          height={H - PAD.top - PAD.bottom} fill={`url(#${id}-hatch)`} />
      ))}
      {parts.map(part => {
        const head = part[0]!;
        const top = part.map(p => `${x(mid(p)).toFixed(1)},${y(p[q.max] as number).toFixed(1)}`);
        const bottom = [...part].reverse().map(p => `${x(mid(p)).toFixed(1)},${y(p[q.min] as number).toFixed(1)}`);
        const line = part.map(p => `${x(mid(p)).toFixed(1)},${y(p[quantity]).toFixed(1)}`).join(' ');
        return (
          <g key={head.at}>
            {part.length > 1 && <polygon points={[...top, ...bottom].join(' ')} className="env-band" />}
            {part.length > 1 ? <polyline points={line} className="env-line" /> :
              <circle cx={x(mid(head))} cy={y(head[quantity])} r="2" className="env-dot" />}
          </g>
        );
      })}
      {limits && [limits.low, limits.high].map(v => (
        <g key={`limit-${v}`}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="env-limit" />
          <text x={W - PAD.right} y={y(v) - 3} textAnchor="end" className="env-limit-text">{`ngưỡng ${formatNumber(v, q.unit, q.digits)}`}</text>
        </g>
      ))}
      <text x={PAD.left} y={H - 8} className="env-axis">{edgeLabel(from)}</text>
      <text x={x(middle)} y={H - 8} textAnchor="middle" className="env-axis">{(long ? dayOnly : hourTime).format(new Date(middle))}</text>
      <text x={W - PAD.right} y={H - 8} textAnchor="end" className="env-axis">{edgeLabel(to)}</text>
    </svg>
  );
}
