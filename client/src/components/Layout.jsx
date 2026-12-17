import { useState, useEffect, useCallback, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';
import { formatDateTime, formatTime } from '../utils/format';
import OnboardingTour from './OnboardingTour';

const USER_NAV = [
  { to: '/dashboard', label: 'Home', end: true },
  { to: '/topup', label: 'Top up wallet' },
  { to: '/history', label: 'Trips & payments' },
  { to: '/vehicles', label: 'My vehicles' },
  { to: '/simulate', label: 'Simulate toll' },
  { to: '/settings', label: 'Account' },
];

const ADMIN_NAV = [
  { to: '/admin', label: 'Overview', end: true },
  { to: '/admin/transactions', label: 'Transactions' },
  { to: '/admin/reports', label: 'Revenue analytics' },
  { to: '/admin/shifts', label: 'Shifts & collections' },
  { to: '/admin/attendants', label: 'Attendants' },
  { to: '/admin/gates', label: 'Plazas & gates' },
  { to: '/admin/tariffs', label: 'Tariff rates' },
  { to: '/admin/gate-simulator', label: 'Gate simulator' },
  { to: '/admin/users', label: 'Road user accounts' },
];

const ATTENDANT_NAV = [
  { to: '/attendant', label: 'Console', end: true },
  { to: '/attendant/history', label: 'My shifts' },
  { to: '/attendant/settings', label: 'Settings' },
];

// Motorist bottom tab bar (phones), per the motorist app template.
const TABS = [
  { to: '/dashboard', label: 'Home', icon: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z' },
  { to: '/history', label: 'Trips', icon: 'M4 6h16M4 12h16M4 18h10' },
  { to: '/vehicles', label: 'Vehicles', icon: 'M5 17h14M6 17l1.5-6h9L18 17M7 17v2M17 17v2' },
  { to: '/settings', label: 'Account', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6' },
];

const PAGE_TITLES = {
  '/dashboard': 'Home',
  '/topup': 'Top up wallet',
  '/history': 'Trips & payments',
  '/vehicles': 'My vehicles',
  '/simulate': 'Simulate toll',
  '/settings': 'Account',
  '/admin': 'Overview',
  '/admin/transactions': 'Transactions',
  '/admin/users': 'Road user accounts',
  '/admin/gates': 'Plazas & gates',
  '/admin/tariffs': 'Tariff rates',
  '/admin/reports': 'Revenue analytics',
  '/admin/attendants': 'Attendants',
  '/admin/shifts': 'Shifts & collections',
};

const LaneMark = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M8 3 5 21M16 3l3 18M12 5v3M12 11v3M12 17v3" />
  </svg>
);

const IconBell = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </svg>
);

const IconMenu = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
  </svg>
);

export default function Layout({ children, isAdmin = false, isAttendant = false }) {
  const { user, admin, attendant, logout, adminLogout, attendantLogout } = useAuth();
  const isRoadUser = !isAdmin && !isAttendant;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [showNotifs, setShowNotifs] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const location = useLocation();
  const navigate = useNavigate();
  const notifRef = useRef(null);
  const [showTour, setShowTour] = useState(false);

  // The guided walkthrough opens the first time each road user signs in on
  // this device (and right after registering); it can be replayed from Account.
  const tourSeenKey = user?.userId ? `avtpp_tour_seen_${user.userId}` : null;
  useEffect(() => {
    if (!isRoadUser) return undefined;
    const pending = localStorage.getItem('avtpp_tour_pending') === '1';
    if (pending || (tourSeenKey && !localStorage.getItem(tourSeenKey))) {
      localStorage.removeItem('avtpp_tour_pending');
      setShowTour(true);
    }
    const onStart = () => setShowTour(true);
    window.addEventListener('avtpp:start-tour', onStart);
    return () => window.removeEventListener('avtpp:start-tour', onStart);
  }, [isRoadUser, tourSeenKey]);

  const closeTour = useCallback(() => {
    setShowTour(false);
    if (tourSeenKey) localStorage.setItem(tourSeenKey, '1');
  }, [tourSeenKey]);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.get('/notifications');
      setNotifications(res.data.notifications || []);
      setUnreadCount(res.data.unreadCount || 0);
    } catch (err) {
      console.error('Failed to load notifications:', err);
    }
  }, []);

  // Close sidebar / notifications on route change
  useEffect(() => {
    setSidebarOpen(false);
    setShowNotifs(false);
  }, [location.pathname]);

  // Close the notifications panel when clicking/tapping outside it or pressing Escape
  useEffect(() => {
    if (!showNotifs) return;
    const onPointerDown = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setShowNotifs(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setShowNotifs(false); };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showNotifs]);

  // Load notifications for road users, then poll every 30s
  useEffect(() => {
    if (isRoadUser && user) {
      loadNotifications();
      const interval = setInterval(loadNotifications, 30000);
      return () => clearInterval(interval);
    }
  }, [isRoadUser, user, loadNotifications]);

  const markAsRead = async (id) => {
    try {
      await api.put(`/notifications/${id}/read`);
      loadNotifications();
    } catch (err) {
      console.error(err);
    }
  };

  const handleLogout = async () => {
    if (isAttendant) {
      if (!confirm('End your shift and sign out?')) return;
      await attendantLogout((summary) => {
        // Hand the shift summary to the sign-in page. Router state is not used
        // because the route guard may redirect before this navigation commits.
        try { if (summary) sessionStorage.setItem('avtpp_last_clockout', JSON.stringify(summary)); } catch { /* storage unavailable */ }
        navigate('/attendant/login', { replace: true });
      });
    } else if (isAdmin) {
      adminLogout();
      navigate('/admin/login');
    } else {
      logout();
      navigate('/login');
    }
  };

  const displayName = isAttendant
    ? (`${attendant?.firstName || ''} ${attendant?.lastName || ''}`.trim() || 'Attendant')
    : isAdmin
      ? (admin?.name || 'Admin')
      : `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || 'User';
  const roleLabel = isAttendant ? 'Lane attendant' : isAdmin ? (admin?.role === 'SuperAdmin' ? 'Administrator' : 'Staff') : 'Motorist';
  const initials = displayName.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
  const avatarPic = isRoadUser ? (user?.profilePicture || null) : null;

  // ── Lane console shell (attendant) ──
  if (isAttendant) {
    const short = `${(attendant?.firstName || '')[0] || ''}. ${attendant?.lastName || ''}`.trim();
    return (
      <div className="lane-shell">
        <header className="lane-header">
          <div className="lane-header-inner">
            <div className="left">
              <div className="brand" style={{ padding: 0 }}>
                <div className="brand-mark"><LaneMark /></div>
                <span className="brand-name">AVTPP <span className="brand-sub">Lane console</span></span>
              </div>
              <span className="lane-divider" />
              <div className="lane-where"><strong>{attendant?.gate?.name || 'Toll gate'}</strong></div>
              <nav className="lane-nav" aria-label="Attendant">
                {ATTENDANT_NAV.map(n => (
                  <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>{n.label}</NavLink>
                ))}
              </nav>
            </div>
            <div className="right">
              <span className="pill pill-ok dot">On shift</span>
              <span className="lane-meta">{attendant?.clockIn ? `Since ${formatTime(attendant.clockIn)} · ` : ''}{short}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={handleLogout} id="logout-btn">End shift</button>
            </div>
          </div>
        </header>
        <div className="page-content">{children}</div>
      </div>
    );
  }

  // ── Operator / motorist shell (light sidebar) ──
  const nav = isAdmin ? ADMIN_NAV : USER_NAV;
  const pageTitle = PAGE_TITLES[location.pathname]
    || (location.pathname.startsWith('/admin/reports/gates/') ? 'Toll gate activity' : null)
    || (isAdmin ? 'Admin' : 'AVTPP');

  const bell = isRoadUser && (
    <div className="notif-wrap" ref={notifRef} style={{ position: 'relative' }}>
      <button className="icon-btn notification-bell" onClick={() => setShowNotifs(!showNotifs)} aria-label="Notifications" id="notification-bell">
        <IconBell />
        {unreadCount > 0 && <span className="notification-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>
      {showNotifs && (
        <div className="notification-panel">
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)', fontWeight: 600, fontSize: '0.9rem' }}>Notifications</div>
          {notifications.length > 0 ? (
            notifications.slice(0, 10).map(n => (
              <div key={n.NotificationID} className={`notif-item ${!n.IsRead ? 'unread' : ''}`} onClick={() => markAsRead(n.NotificationID)}>
                <div className="notif-title">{n.Title}</div>
                <div className="notif-message">{n.Message}</div>
                <div className="notif-time">{formatDateTime(n.CreatedAt)}</div>
              </div>
            ))
          ) : (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--muted)', fontSize: '0.85rem' }}>No notifications</div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className={`shell${isRoadUser ? ' has-tabbar' : ''}`}>
      {sidebarOpen && <div className="shell-scrim" onClick={() => setSidebarOpen(false)} />}

      <aside className={`shell-side ${sidebarOpen ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><LaneMark /></div>
          <span className="brand-name">AVTPP{isAdmin && <span className="brand-sub"> · Administrator</span>}</span>
        </div>
        <nav className="side-nav" aria-label="Primary">
          {nav.map(n => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="side-user">
          <div className="side-user-row">
            <span className="avatar">{avatarPic ? <img src={avatarPic} alt="" /> : initials}</span>
            <span className="side-user-text"><strong>{displayName}</strong>{roleLabel !== displayName && <span>{roleLabel}</span>}</span>
          </div>
          <button type="button" className="side-signout" onClick={handleLogout} id="logout-btn">Sign out</button>
        </div>
      </aside>

      <div className="shell-main">
        <header className={`shell-top${isRoadUser ? '' : ' mobile-only'}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <button className="icon-btn square menu-toggle-v3" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Toggle menu" id="menu-toggle-btn">
              <IconMenu />
            </button>
            <span className="title">{pageTitle}</span>
          </div>
          <div className="actions">
            {bell}
            <span className="avatar" title={displayName}>{avatarPic ? <img src={avatarPic} alt="" /> : initials}</span>
          </div>
        </header>
        <div className="page-content">{children}</div>
      </div>

      {isRoadUser && (
        <nav className="tabbar" aria-label="App">
          {TABS.map(t => (
            <NavLink key={t.to} to={t.to} end className={({ isActive }) => (isActive ? 'active' : '')}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>
              {t.label}
            </NavLink>
          ))}
        </nav>
      )}

      {showTour && <OnboardingTour onClose={closeTour} />}
    </div>
  );
}
