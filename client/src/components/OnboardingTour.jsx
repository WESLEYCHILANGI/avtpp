import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

// Guided walkthrough for road users. Each step opens the page it is about,
// puts a spotlight on the real control and explains what it is for and how to
// reach it. `targets` are tried in order and the first one visible on screen is
// used, so the same step can point at the sidebar on a computer and at the
// bottom tabs or menu button on a phone.
const STEPS = [
  {
    route: '/dashboard',
    title: 'Welcome to AVTPP',
    body: 'This short walkthrough shows you around your account, one screen at a time. It takes about a minute, and you can leave it whenever you like.',
  },
  {
    route: '/dashboard',
    targets: ['.wallet-hero'],
    title: 'Your toll wallet',
    body: 'This is your balance. Each time one of your vehicles passes a toll gate, the toll is taken from here automatically, so the barrier opens without stopping. Keep it topped up.',
    how: 'You are on Home. Return here at any time from Home in the menu.',
  },
  {
    route: '/dashboard',
    targets: ['#qa-topup'],
    title: 'Top up',
    body: 'Press Top up to add money to your wallet with MTN, Airtel or Zamtel mobile money.',
    how: { desktop: 'You can also open Top up wallet in the menu on the left.', mobile: 'You can also tap the menu button at the top and choose Top up wallet.' },
  },
  {
    route: '/topup',
    targets: ['.mo-cols > .mo-stack:first-child', '.mo-topup'],
    title: 'Choose an amount',
    body: 'Tap one of the quick amounts or type your own. The new balance updates as you choose, so you can see what you will have before paying.',
    how: 'Menu › Top up wallet',
  },
  {
    route: '/topup',
    targets: ['.mo-cols > .mo-stack:last-child', '#topup-submit'],
    title: 'Pay with mobile money',
    body: 'Pick MTN, Airtel or Zamtel, check the mobile money number and press the button. You approve the payment on your phone and the money reaches your wallet straight away.',
  },
  {
    route: '/vehicles',
    targets: ['#add-vehicle-btn'],
    title: 'Register your vehicles',
    body: 'Add each vehicle with its number plate and class. Toll gates read the number plate, so this is how the system knows a toll belongs to you.',
    how: { desktop: 'Menu › My vehicles', mobile: 'Tap Vehicles in the bar at the bottom.' },
  },
  {
    route: '/simulate',
    targets: ['[data-tour="simulate"]'],
    title: 'Try a toll passage',
    body: 'Choose one of your vehicles and a toll gate to see exactly how a toll is charged, without driving anywhere.',
    how: { desktop: 'Menu › Simulate toll', mobile: 'Tap the menu button at the top and choose Simulate toll.' },
  },
  {
    route: '/history',
    targets: ['[data-tour="history"]'],
    title: 'Your trips and payments',
    body: 'Every toll and top-up is listed on this page. Filter by date, vehicle or gate, open any trip to see its receipt, or export your records.',
    how: { desktop: 'Menu › Trips & payments', mobile: 'Tap Trips in the bar at the bottom.' },
  },
  {
    route: '/history',
    targets: ['#notification-bell'],
    title: 'Notifications',
    body: 'The bell shows a number when something needs your attention: a toll charged, a payment declined or a low balance. Tap it to read the messages.',
    how: 'The bell stays at the top of every page.',
  },
  {
    route: '/dashboard',
    targets: ['.tabbar', '.side-nav', '#menu-toggle-btn'],
    title: 'Getting around',
    body: {
      desktop: 'Use this menu to move between pages at any time: Home, Top up wallet, Trips & payments, My vehicles, Simulate toll and Account.',
      mobile: 'Use these tabs to move between Home, Trips, Vehicles and Account. For Top up wallet and Simulate toll, tap the menu button at the top.',
    },
  },
  {
    route: '/settings',
    targets: ['[data-tour="replay-tour"]'],
    title: 'Your account',
    body: 'Update your details, profile picture and password on this page. You can come back here and replay this walkthrough whenever you need a refresher.',
    how: { desktop: 'Menu › Account', mobile: 'Tap Account in the bar at the bottom.' },
  },
  {
    route: '/dashboard',
    title: "You're ready",
    body: 'Top up your wallet and add your first vehicle, and you can drive through any toll gate on the network without stopping.',
  },
];

const PAD = 8;            // space between the control and the spotlight edge
const GAP = 14;           // space between the spotlight and the card
const MOBILE = 640;       // below this width the card docks to the screen edge

const visible = (el) => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    && r.right > 0 && r.left < window.innerWidth;
};
const pick = (v, isMobile) => (v && typeof v === 'object' ? (isMobile ? v.mobile : v.desktop) : v);

export default function OnboardingTour({ onClose }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [cardPos, setCardPos] = useState(null);
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < MOBILE);
  const cardRef = useRef(null);
  const targetRef = useRef(null);
  const step = STEPS[i];
  const isLast = i === STEPS.length - 1;

  const finish = useCallback(() => {
    onClose();
    navigate('/dashboard');
  }, [onClose, navigate]);
  const next = useCallback(() => (isLast ? finish() : setI(n => n + 1)), [isLast, finish]);
  const back = useCallback(() => setI(n => Math.max(0, n - 1)), []);

  // Open the step's page.
  useEffect(() => {
    if (step.route && location.pathname !== step.route) navigate(step.route);
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  // Find the step's control once its page has rendered, bring it into view and
  // measure it. A step whose control is missing still shows, centred.
  useEffect(() => {
    let cancelled = false;
    targetRef.current = null;
    setRect(null);
    if (!step.targets) return undefined;
    const started = Date.now();
    const find = () => {
      if (cancelled) return;
      const el = step.targets.map(s => [...document.querySelectorAll(s)].find(visible)).find(Boolean);
      if (el) {
        targetRef.current = el;
        // Tall controls go to the top of the screen (clear of the sticky page
        // header), leaving room for the card; on phones the card docks below.
        const phone = window.innerWidth < MOBILE;
        const tall = el.getBoundingClientRect().height > window.innerHeight * (phone ? 0.3 : 0.45);
        el.style.scrollMarginTop = '72px';
        el.scrollIntoView({ block: tall ? 'start' : 'center', inline: 'nearest' });
        requestAnimationFrame(() => { if (!cancelled) setRect(el.getBoundingClientRect()); });
      } else if (Date.now() - started < 4000) {
        setTimeout(find, 120);
      }
    };
    find();
    return () => { cancelled = true; };
  }, [i, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the control when the window is resized or the page scrolls.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setIsMobile(window.innerWidth < MOBILE);
        if (targetRef.current) setRect(targetRef.current.getBoundingClientRect());
      });
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, []);

  // Place the card beside the spotlight without covering it: below, above,
  // right, then left, whichever fits first. If none does (a very large
  // control), dock it in the bottom corner. On phones it docks to whichever
  // screen edge is away from the control.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const vw = window.innerWidth; const vh = window.innerHeight;
    const ch = card.offsetHeight; const cw = card.offsetWidth;
    if (!rect) { setCardPos({ centered: true }); return; }
    const M = 12;
    if (isMobile) {
      // Dock on the side of the control with room for the card; if neither
      // side has room, use the larger one.
      const above = rect.top - PAD - M;
      const below = vh - rect.bottom - PAD - M;
      const useTop = above >= ch || (below < ch && above > below);
      setCardPos(useTop ? { top: M, dock: true } : { bottom: M, dock: true });
      return;
    }
    const clampX = (x) => Math.min(Math.max(M, x), vw - cw - M);
    const clampY = (y) => Math.min(Math.max(M, y), vh - ch - M);
    const fits = ({ top, left }) => top >= M && left >= M && top + ch <= vh - M && left + cw <= vw - M;
    const midX = clampX(rect.left + rect.width / 2 - cw / 2);
    const midY = clampY(rect.top + rect.height / 2 - ch / 2);
    const options = [
      { top: rect.bottom + PAD + GAP, left: midX },
      { top: rect.top - PAD - GAP - ch, left: midX },
      { top: midY, left: rect.right + PAD + GAP },
      { top: midY, left: rect.left - PAD - GAP - cw },
    ];
    setCardPos(options.find(fits) || { top: vh - ch - M, left: vw - cw - M });
  }, [rect, isMobile, i]);

  // Keyboard: Esc leaves, arrows move between steps.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, back, onClose]);

  useEffect(() => { cardRef.current?.focus(); }, [i]);

  // While open, extra room below the page lets any control scroll up to the
  // top of the screen, clear of the card (see .tour-open in App.css).
  useEffect(() => {
    document.body.classList.add('tour-open');
    return () => document.body.classList.remove('tour-open');
  }, []);

  const how = pick(step.how, isMobile);
  const body = pick(step.body, isMobile);
  const spot = rect && {
    top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2,
  };
  const cardStyle = !cardPos || cardPos.centered
    ? { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
    : cardPos.dock
      ? { left: 12, right: 12, ...(cardPos.top != null ? { top: cardPos.top } : { bottom: cardPos.bottom }) }
      : { top: cardPos.top, left: cardPos.left };

  return (
    <div className="tour-layer" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {/* Blocks clicks on the page underneath; the spotlight dims everything but the control. */}
      <div className={`tour-backdrop${spot ? ' clear' : ''}`} />
      {spot && <div className="tour-spotlight" style={spot} aria-hidden="true" />}

      <div className="tour-card" ref={cardRef} tabIndex={-1} style={cardStyle}>
        <div className="tour-step-count">Step {i + 1} of {STEPS.length}</div>
        <h3 className="tour-title" id="tour-title">{step.title}</h3>
        <p className="tour-body" aria-live="polite">{body}</p>
        {how && <div className="tour-where">{how}</div>}

        <div className="tour-progress" aria-hidden="true">
          <span style={{ width: `${((i + 1) / STEPS.length) * 100}%` }} />
        </div>

        <div className="tour-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Skip tour</button>
          <div className="tour-nav">
            {i > 0 && <button type="button" className="btn btn-outline btn-sm" onClick={back}>Back</button>}
            <button type="button" className="btn btn-primary btn-sm" onClick={next}>{isLast ? 'Finish' : 'Next'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
