import { useRef } from 'react';

/**
 * Segmented tab control for switching between related views (e.g. tables).
 * items: [{ key, label, count?, attention? }]
 * Keyboard: Left/Right/Home/End move between tabs (WAI-ARIA tabs pattern).
 */
export default function Tabs({ items, value, onChange, label, id }) {
  const refs = useRef([]);

  const onKeyDown = (e, i) => {
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % items.length;
    if (e.key === 'ArrowLeft') next = (i - 1 + items.length) % items.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = items.length - 1;
    if (next === null) return;
    e.preventDefault();
    onChange(items[next].key);
    refs.current[next]?.focus();
  };

  return (
    <div className="seg" role="tablist" aria-label={label} id={id}>
      {items.map((t, i) => {
        const selected = t.key === value;
        return (
          <button
            key={t.key}
            ref={el => { refs.current[i] = el; }}
            type="button"
            role="tab"
            id={id ? `${id}-${t.key}` : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className="seg-btn"
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
            {t.count != null && <span className={`seg-count${t.attention && t.count > 0 ? ' attention' : ''}`}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
