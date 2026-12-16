import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../utils/format';

// Single-series area chart of daily toll totals (wallet + cash).
// days: [{ day: 'YYYY-MM-DD', walletRevenue, cashRevenue, ... }]

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function niceStep(max, ticks = 2) {
  if (max <= 0) return 1;
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}

const compact = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : `${+n.toFixed(0)}`);

function dayLabel(iso, long = false) {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString('en-GB', long
    ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
    : { day: 'numeric', month: 'short' });
}

export default function TrendArea({ days = [], height = 180 }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const m = { top: 12, right: 10, bottom: 24, left: 40 };
  const plotW = Math.max(0, width - m.left - m.right);
  const plotH = Math.max(0, height - m.top - m.bottom);
  const totals = days.map(d => (Number(d.walletRevenue) || 0) + (Number(d.cashRevenue) || 0));
  const maxTotal = Math.max(0, ...totals);
  const empty = days.length === 0 || maxTotal === 0;
  const step = niceStep(maxTotal);
  const yMax = maxTotal > 0 ? Math.ceil(maxTotal / step) * step : 1;
  const ticks = [];
  if (!empty) for (let v = 0; v <= yMax + 1e-9; v += step) ticks.push(v);

  const n = days.length;
  const x = (i) => m.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v) => m.top + plotH - (v / yMax) * plotH;
  const base = m.top + plotH;

  const linePts = totals.map((t, i) => `${x(i).toFixed(1)},${y(t).toFixed(1)}`);
  const lineD = linePts.length ? `M${linePts.join('L')}` : '';
  const areaD = linePts.length ? `${lineD}L${x(n - 1).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z` : '';

  // sparse x labels: roughly one per 80px, always include the last day
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 80))));
  const showLabel = (i) => i === n - 1 || (i % every === 0 && n - 1 - i >= every / 2);

  // full-height hit bands centred on each point
  const half = n <= 1 ? plotW / 2 : plotW / (n - 1) / 2;

  const onKeyDown = (e) => {
    if (!n) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); setHover(h => (h == null ? 0 : Math.min(n - 1, h + 1))); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); setHover(h => (h == null ? n - 1 : Math.max(0, h - 1))); }
    if (e.key === 'Home') { e.preventDefault(); setHover(0); }
    if (e.key === 'End') { e.preventDefault(); setHover(n - 1); }
    if (e.key === 'Escape') setHover(null);
  };

  const total = totals.reduce((a, b) => a + b, 0);
  const aria = empty
    ? 'Daily toll revenue: no revenue in this period'
    : `Daily toll revenue, ${n} days from ${dayLabel(days[0].day)} to ${dayLabel(days[n - 1].day)}, total ${formatMoney(total)}, peak ${formatMoney(maxTotal)}. Use left and right arrow keys to read each day.`;
  const hov = hover != null && days[hover] ? { d: days[hover], t: totals[hover] } : null;

  return (
    <div className="chart" ref={ref} tabIndex={0} onKeyDown={onKeyDown} onBlur={() => setHover(null)}
      role="img" aria-label={aria} style={{ height }}>
      {width > 0 && (
        <svg height={height} viewBox={`0 0 ${width} ${height}`} onMouseLeave={() => setHover(null)} aria-hidden="true">
          {ticks.map(t => (
            <g key={t}>
              <line className={t === 0 ? 'baseline' : 'gridline'} x1={m.left} x2={width - m.right}
                y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} />
              <text className="tick" x={m.left - 8} y={y(t) + 4} textAnchor="end">{compact(t)}</text>
            </g>
          ))}
          {empty && <line className="baseline" x1={m.left} x2={width - m.right} y1={base + 0.5} y2={base + 0.5} />}
          {!empty && (
            <>
              <path d={areaD} fill="var(--accent)" fillOpacity="0.1" stroke="none" />
              <path d={lineD} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}
          {days.map((d, i) => showLabel(i) && (
            <text key={d.day} className="tick" x={x(i)} y={height - 6}
              textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'}>{dayLabel(d.day)}</text>
          ))}
          {hov && !empty && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={m.top} y2={base} stroke="var(--chart-axis)" strokeWidth="1" />
              <circle cx={x(hover)} cy={y(hov.t)} r="5" fill="var(--accent)" stroke="var(--white)" strokeWidth="2" />
            </g>
          )}
          {!empty && days.map((d, i) => (
            <rect key={`hit-${d.day}`} x={Math.max(m.left, x(i) - half)} y={m.top}
              width={Math.max(1, Math.min(x(i) + half, width - m.right) - Math.max(m.left, x(i) - half))}
              height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
          ))}
        </svg>
      )}
      {empty && width > 0 && <div className="chart-empty">No revenue in this period</div>}
      {hov && !empty && width > 0 && (
        <div className="chart-tooltip" style={{
          left: Math.min(Math.max(x(hover), 90), width - 90),
          top: Math.max(y(hov.t), m.top + 46),
          minWidth: 0,
        }}>
          <div className="tt-title">{dayLabel(hov.d.day, true)}</div>
          <div className="tt-row"><span>Total</span><strong>{formatMoney(hov.t)}</strong></div>
        </div>
      )}
    </div>
  );
}
