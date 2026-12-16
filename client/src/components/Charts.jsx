import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../utils/format';

// Two-series palette (wallet = categorical slot 1, cash = slot 2), validated for
// colour-vision deficiency and contrast in light and dark themes. Colours come
// from CSS variables (--series-1 / --series-2) so the theme swaps them.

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

function niceStep(max, ticks = 4) {
  if (max <= 0) return 1;
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}

const compact = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : `${n}`);

function dayLabel(iso, withYear = false) {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString('en-US', withYear ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
}

// Rounded data-end on top, square at the baseline.
function topRoundedRect(x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, h, w / 2));
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function Legend({ items }) {
  return (
    <div className="chart-legend">
      {items.map(i => (
        <span className="legend-item" key={i.label}>
          <span className={`legend-key ${i.kind}`} aria-hidden="true" />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/**
 * Stacked daily columns: wallet (bottom) + cash (top).
 * days: [{ day: 'YYYY-MM-DD', walletRevenue, cashRevenue, completed, failed, cashCount }]
 */
export function DailyRevenueChart({ days, height = 240 }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const m = { top: 28, right: 8, bottom: 26, left: 44 };
  const plotW = Math.max(0, width - m.left - m.right);
  const plotH = height - m.top - m.bottom;
  const totals = days.map(d => d.walletRevenue + d.cashRevenue);
  const maxTotal = Math.max(0, ...totals);
  const step = niceStep(maxTotal);
  const yMax = maxTotal > 0 ? Math.ceil(maxTotal / step) * step : 4;
  const ticks = [];
  for (let v = 0; v <= yMax + 1e-9; v += maxTotal > 0 ? step : 1) ticks.push(v);
  const band = days.length ? plotW / days.length : 0;
  const barW = Math.max(2, Math.min(24, band * 0.62));
  const y = (v) => m.top + plotH - (v / yMax) * plotH;
  const labelEvery = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor(plotW / 64))));
  const empty = maxTotal === 0;
  const hov = hover != null ? days[hover] : null;

  const onKeyDown = (e) => {
    if (!days.length) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); setHover(h => (h == null ? 0 : Math.min(days.length - 1, h + 1))); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); setHover(h => (h == null ? days.length - 1 : Math.max(0, h - 1))); }
    if (e.key === 'Escape') setHover(null);
  };

  return (
    <div className="chart" ref={ref} tabIndex={0} onKeyDown={onKeyDown} onBlur={() => setHover(null)}
      role="img" aria-label={`Daily revenue, ${days.length} days. Use the table view for exact values.`}>
      {width > 0 && (
        <svg height={height} viewBox={`0 0 ${width} ${height}`} onMouseLeave={() => setHover(null)}>
          {ticks.map(t => (
            <g key={t}>
              <line className={t === 0 ? 'baseline' : 'gridline'} x1={m.left} x2={width - m.right} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} />
              <text className="tick" x={m.left - 8} y={y(t) + 4} textAnchor="end">{compact(t)}</text>
            </g>
          ))}
          <text className="tick" x={m.left - 8} y={11} textAnchor="end">ZMW</text>
          {days.map((d, i) => {
            const cx = m.left + band * i + band / 2;
            const x = cx - barW / 2;
            const wH = (d.walletRevenue / yMax) * plotH;
            const cH = (d.cashRevenue / yMax) * plotH;
            const gap = wH > 0 && cH > 0 ? 2 : 0;
            const base = m.top + plotH;
            return (
              <g key={d.day}>
                {hover === i && <rect className="band-hover" x={m.left + band * i} y={m.top} width={band} height={plotH} rx="4" />}
                {wH > 0 && (cH > 0
                  ? <rect className="seg-wallet" x={x} y={base - wH} width={barW} height={wH} />
                  : <path className="seg-wallet" d={topRoundedRect(x, base - wH, barW, wH, 4)} />)}
                {cH > 0 && <path className="seg-cash" d={topRoundedRect(x, base - wH - gap - cH, barW, cH, 4)} />}
                {i % labelEvery === 0 && (
                  <text className="tick" x={cx} y={height - 8} textAnchor="middle">{dayLabel(d.day)}</text>
                )}
                {/* hit target: the whole band */}
                <rect x={m.left + band * i} y={m.top} width={band} height={plotH} fill="transparent"
                  onMouseEnter={() => setHover(i)} />
              </g>
            );
          })}
        </svg>
      )}
      {empty && width > 0 && <div className="chart-empty">No revenue in this period</div>}
      {hov && width > 0 && (
        <div className="chart-tooltip" style={{
          left: Math.min(Math.max(m.left + band * hover + band / 2, 90), width - 90),
          top: Math.max(y(hov.walletRevenue + hov.cashRevenue), m.top + 40),
        }}>
          <div className="tt-title">{dayLabel(hov.day, true)}</div>
          <div className="tt-row"><span><span className="legend-key wallet" />Wallet</span><span>{formatMoney(hov.walletRevenue)}</span></div>
          <div className="tt-row"><span><span className="legend-key cash" />Cash</span><span>{formatMoney(hov.cashRevenue)}</span></div>
          <div className="tt-row" style={{ borderTop: '1px solid var(--gray-100)', marginTop: 4, paddingTop: 4 }}>
            <span>Total</span><strong>{formatMoney(hov.walletRevenue + hov.cashRevenue)}</strong>
          </div>
          <div className="tt-row"><span>Tolls</span><span>{hov.completed + hov.cashCount}{hov.failed ? ` · ${hov.failed} failed` : ''}</span></div>
        </div>
      )}
    </div>
  );
}

/**
 * Ranked horizontal bars. items: [{ key, label, sub?, segments: [{ kind: 'wallet'|'cash', value }], valueSub? }]
 * A single-kind list needs no legend (the card title names it).
 */
export function BarList({ items, emptyText = 'No data for this period', limit, format = formatMoney }) {
  const shown = limit ? items.slice(0, limit) : items;
  const totalOf = (it) => it.segments.reduce((t, s) => t + s.value, 0);
  const max = Math.max(0, ...shown.map(totalOf));
  if (!shown.length || max === 0) return <p className="muted text-sm" style={{ margin: 0 }}>{emptyText}</p>;
  return (
    <div className="barlist">
      {shown.map(it => {
        const total = totalOf(it);
        return (
          <div className="barlist-row" key={it.key} title={`${it.label}: ${format(total)}`}>
            <div className="barlist-label">
              <span className="name">{it.label}</span>
              {it.sub && <span className="sub">{it.sub}</span>}
            </div>
            <div className="barlist-track" aria-hidden="true">
              {it.segments.filter(s => s.value > 0).map(s => (
                <span key={s.kind} className={`barlist-fill ${s.kind}`} style={{ width: `${(s.value / max) * 100}%` }} />
              ))}
            </div>
            <div className="barlist-value">
              {format(total)}
              {it.valueSub && <span className="sub">{it.valueSub}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Part-to-whole bar with a legend row. parts: [{ kind, label, value, display? }] */
export function ProportionBar({ parts, format = (v) => v, ariaLabel }) {
  const total = parts.reduce((t, p) => t + p.value, 0);
  return (
    <div>
      <div className={`propbar${total === 0 ? ' empty' : ''}`} role="img" aria-label={ariaLabel}>
        {total > 0 && parts.filter(p => p.value > 0).map(p => (
          <span key={p.kind} className={p.kind} style={{ width: `${(p.value / total) * 100}%` }} />
        ))}
      </div>
      <div className="kv">
        {parts.map(p => (
          <div className="kv-row" key={p.kind}>
            <span className="k legend-item"><span className={`legend-key ${p.kind}`} aria-hidden="true" />{p.label}</span>
            <span className="v">
              {p.display ?? format(p.value)}
              <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                {total > 0 ? `${Math.round((p.value / total) * 100)}%` : '—'}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const pad2 = (h) => String(h).padStart(2, '0');

/**
 * Vehicles per hour of day (00–23). The busiest hour is drawn in full ink.
 * hours: [{ hour, vehicles }]
 */
export function HourlyBars({ hours }) {
  const max = Math.max(0, ...hours.map(h => h.vehicles));
  if (!max) return <p className="muted text-sm" style={{ margin: 0 }}>No traffic in this period</p>;
  const peak = hours.reduce((a, b) => (b.vehicles > a.vehicles ? b : a));
  return (
    <div>
      <div className="hourbars" role="img" aria-label={`Vehicles by hour of day. Busiest hour ${pad2(peak.hour)}:00 with ${peak.vehicles} vehicles.`}>
        {hours.map(h => (
          <span
            key={h.hour}
            className={`col${h.hour === peak.hour ? ' peak' : ''}`}
            style={{ height: `${(h.vehicles / max) * 100}%` }}
            title={`${pad2(h.hour)}:00–${pad2(h.hour)}:59 · ${h.vehicles} vehicles`}
          />
        ))}
      </div>
      <div className="hourbars-axis" aria-hidden="true">
        {hours.map(h => <span key={h.hour}>{h.hour % 3 === 0 ? pad2(h.hour) : ''}</span>)}
      </div>
    </div>
  );
}
