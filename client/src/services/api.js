// Same-origin '/api' by default (backend serves the built frontend in one deploy).
// Override with VITE_API_BASE for a split frontend/backend setup.
const API_BASE = import.meta.env.VITE_API_BASE || '/api';

// Auth endpoints where a 401 is a normal business response (wrong password,
// etc.) rather than an expired session — must NOT trigger an auto-logout.
const AUTH_ENDPOINT = /^\/auth\/(login|register|forgot-password|reset-password|admin\/login|attendant\/login)/;

// Session storage per role. The last argument of api.get/post/put/delete is
// the role: falsy = road user, true = admin, 'attendant' = toll attendant.
const SESSIONS = {
  user: { tokenKey: 'avtpp_token', dataKey: 'avtpp_user', loginPath: '/login' },
  admin: { tokenKey: 'avtpp_admin_token', dataKey: 'avtpp_admin', loginPath: '/admin/login' },
  attendant: { tokenKey: 'avtpp_attendant_token', dataKey: 'avtpp_attendant', loginPath: '/attendant/login' },
};

function sessionFor(role) {
  if (role === 'attendant') return SESSIONS.attendant;
  return role ? SESSIONS.admin : SESSIONS.user;
}

// Session expired / token rejected on an authenticated request: clear the
// stored session and send the user to the appropriate login screen.
function handleSessionExpiry(session) {
  localStorage.removeItem(session.tokenKey);
  localStorage.removeItem(session.dataKey);
  if (window.location.pathname !== session.loginPath) {
    window.location.assign(session.loginPath);
  }
}

async function request(method, path, data = null, role = false) {
  const session = sessionFor(role);
  const token = localStorage.getItem(session.tokenKey);

  const config = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };

  if (token) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }

  if (data) {
    config.body = JSON.stringify(data);
  }

  const res = await fetch(`${API_BASE}${path}`, config);

  // Handle CSV downloads
  if (res.headers.get('content-type')?.includes('text/csv')) {
    const blob = await res.blob();
    return { data: blob, ok: true };
  }

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    // A token was sent but rejected on a protected route → the session expired.
    if ((res.status === 401 || res.status === 403) && token && !AUTH_ENDPOINT.test(path)) {
      handleSessionExpiry(session);
      throw { status: res.status, message: 'Your session has expired. Please log in again.', data: json };
    }
    throw { status: res.status, message: json.error || 'Request failed', data: json };
  }

  return { data: json, status: res.status, ok: true };
}

const api = {
  get: (path, role) => request('GET', path, null, role),
  post: (path, data, role) => request('POST', path, data, role),
  put: (path, data, role) => request('PUT', path, data, role),
  delete: (path, role) => request('DELETE', path, null, role),
};

export default api;
