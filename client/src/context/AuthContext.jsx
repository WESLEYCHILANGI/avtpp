import { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';

const AuthContext = createContext(null);

function readStoredTheme() {
  const t = localStorage.getItem('avtpp_theme');
  return t === 'light' ? 'light' : 'dark';
}

// Read a persisted session synchronously so the correct auth state is available
// on the first render (avoids a redirect flash and a setState-in-effect).
function readStoredSession(tokenKey, dataKey) {
  try {
    const token = localStorage.getItem(tokenKey);
    const data = localStorage.getItem(dataKey);
    if (token && data) {
      return JSON.parse(data);
    }
  } catch (err) {
    console.error('Failed to parse stored auth data, clearing:', err);
    localStorage.removeItem(tokenKey);
    localStorage.removeItem(dataKey);
  }
  return null;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => readStoredSession('avtpp_token', 'avtpp_user'));
  const [admin, setAdmin] = useState(() => readStoredSession('avtpp_admin_token', 'avtpp_admin'));
  const [attendant, setAttendant] = useState(() => readStoredSession('avtpp_attendant_token', 'avtpp_attendant'));
  const [loading] = useState(false);
  const [theme, setThemeState] = useState(readStoredTheme);

  // Apply + persist theme whenever it changes
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('avtpp_theme', theme);
  }, [theme]);

  const setTheme = (t) => setThemeState(t === 'dark' ? 'dark' : 'light');
  const toggleTheme = () => setThemeState(t => (t === 'dark' ? 'light' : 'dark'));

  // Merge partial changes into the current user and persist them
  const updateUser = (partial) => {
    setUser(prev => {
      const next = { ...(prev || {}), ...partial };
      localStorage.setItem('avtpp_user', JSON.stringify(next));
      return next;
    });
  };

  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    localStorage.setItem('avtpp_token', res.data.token);
    localStorage.setItem('avtpp_user', JSON.stringify(res.data.user));
    setUser(res.data.user);
    return res.data;
  };

  const register = async (data) => {
    const res = await api.post('/auth/register', data);
    localStorage.setItem('avtpp_token', res.data.token);
    localStorage.setItem('avtpp_user', JSON.stringify(res.data.user));
    localStorage.setItem('avtpp_tour_pending', '1'); // show the welcome tour on first load
    setUser(res.data.user);
    return res.data;
  };

  const adminLogin = async (email, password) => {
    const res = await api.post('/auth/admin/login', { email, password });
    localStorage.setItem('avtpp_admin_token', res.data.token);
    localStorage.setItem('avtpp_admin', JSON.stringify(res.data.admin));
    setAdmin(res.data.admin);
    return res.data;
  };

  const logout = () => {
    localStorage.removeItem('avtpp_token');
    localStorage.removeItem('avtpp_user');
    setUser(null);
  };

  const adminLogout = () => {
    localStorage.removeItem('avtpp_admin_token');
    localStorage.removeItem('avtpp_admin');
    setAdmin(null);
  };

  // Signing in clocks the attendant in (the server opens or resumes a shift).
  const attendantLogin = async (email, password) => {
    const res = await api.post('/auth/attendant/login', { email, password });
    const session = { ...res.data.attendant, shiftId: res.data.shift?.ShiftID, clockIn: res.data.shift?.ClockIn };
    localStorage.setItem('avtpp_attendant_token', res.data.token);
    localStorage.setItem('avtpp_attendant', JSON.stringify(session));
    setAttendant(session);
    return res.data;
  };

  // Signing out clocks the attendant out. The local session is cleared even if
  // the request fails, so a dropped connection cannot trap them signed in.
  // `beforeClear(summary)` runs before the session is cleared, so the caller can
  // leave the protected page (carrying the shift summary) before the route
  // guard redirects.
  const attendantLogout = async (beforeClear) => {
    let summary = null;
    try {
      const res = await api.post('/attendant/logout', {}, 'attendant');
      summary = res.data.shift;
    } catch (err) {
      console.error('Clock-out request failed:', err);
    }
    beforeClear?.(summary);
    localStorage.removeItem('avtpp_attendant_token');
    localStorage.removeItem('avtpp_attendant');
    setAttendant(null);
    return summary;
  };

  return (
    <AuthContext.Provider value={{ user, admin, attendant, loading, login, register, logout, adminLogin, adminLogout, attendantLogin, attendantLogout, updateUser, theme, setTheme, toggleTheme }}>
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
