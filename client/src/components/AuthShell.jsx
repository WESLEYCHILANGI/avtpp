import './auth.css';

const DEFAULT_FOOT = ['Automated Vehicle Toll Payment Platform · Zambia'];

/**
 * Split-screen frame for every sign-in / sign-up screen:
 * dark brand panel on the left, form panel on the right (stacks under 860px).
 * foot: array of short strings shown along the bottom of the brand panel.
 */
export default function AuthShell({ headline, sub, foot = DEFAULT_FOOT, children }) {
  return (
    <div className="auth-shell">
      <section className="auth-brand" aria-label="AVTPP">
        <div className="brand">
          <div className="brand-mark">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M8 3 5 21M16 3l3 18M12 5v3M12 11v3M12 17v3" />
            </svg>
          </div>
          <div className="brand-name">AVTPP</div>
        </div>
        <div>
          {headline && <h2>{headline}</h2>}
          {sub && <p>{sub}</p>}
        </div>
        <div className="foot">
          {foot.map((f) => <span key={f}>{f}</span>)}
        </div>
      </section>

      <main className="auth-panel">
        {children}
      </main>
    </div>
  );
}
