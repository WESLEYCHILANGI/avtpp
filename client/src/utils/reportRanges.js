// Report period presets shared by the revenue analytics pages.
export const RANGES = [
  { key: 'today', label: 'Today', days: 1 },
  { key: '7d', label: '7 days', days: 7 },
  { key: '30d', label: '30 days', days: 30 },
  { key: '90d', label: '90 days', days: 90 },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom' },
];

export function isoLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function rangeDates(key) {
  const r = RANGES.find(x => x.key === key);
  if (!r?.days) return { dateFrom: '', dateTo: '' };
  const to = new Date();
  const from = new Date();
  from.setDate(to.getDate() - (r.days - 1));
  return { dateFrom: isoLocal(from), dateTo: isoLocal(to) };
}

export const pct = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
export const signedPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`);
export const count = (v) => (Number(v) || 0).toLocaleString();

// Activity tiers come from the server (traffic vs the network average per gate).
// Shape carries the meaning in the monochrome theme; the label always says it.
export const TIER_META = {
  busy: { label: 'Busy', cls: 'badge badge-primary' },
  moderate: { label: 'Moderate', cls: 'badge' },
  light: { label: 'Light', cls: 'badge badge-warning' },
  none: { label: 'No activity', cls: 'badge badge-danger' },
};
export const TIER_ORDER = ['busy', 'moderate', 'light', 'none'];
