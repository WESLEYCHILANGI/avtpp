import { Routes, Route, Navigate } from 'react-router-dom';

// Layout
import Layout from './components/Layout';
import { ProtectedRoute, AdminProtectedRoute, AttendantProtectedRoute, GuestRoute } from './components/ProtectedRoute';

// User Pages
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import Dashboard from './pages/Dashboard';
import TopUp from './pages/TopUp';
import PaymentHistory from './pages/PaymentHistory';
import Vehicles from './pages/Vehicles';
import SimulateToll from './pages/SimulateToll';
import Settings from './pages/Settings';

// Admin Pages
import AdminLogin from './pages/admin/AdminLogin';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminUsers from './pages/admin/AdminUsers';
import AdminGates from './pages/admin/AdminGates';
import AdminTariffs from './pages/admin/AdminTariffs';
import AdminReports from './pages/admin/AdminReports';
import AdminGateActivity from './pages/admin/AdminGateActivity';
import AdminAttendants from './pages/admin/AdminAttendants';
import AdminShifts from './pages/admin/AdminShifts';
import AdminTransactions from './pages/admin/AdminTransactions';
import AdminGateSimulator from './pages/admin/AdminGateSimulator';

// Toll Attendant Pages
import AttendantLogin from './pages/attendant/AttendantLogin';
import AttendantConsole from './pages/attendant/AttendantConsole';
import AttendantHistory from './pages/attendant/AttendantHistory';
import AttendantSettings from './pages/attendant/AttendantSettings';
import LaneDisplay from './pages/attendant/LaneDisplay';

// Styles
import './App.css';

function App() {
  return (
    <Routes>
      {/* ── Public / Guest Routes ── */}
      <Route
        path="/login"
        element={
          <GuestRoute>
            <Login />
          </GuestRoute>
        }
      />
      <Route
        path="/register"
        element={
          <GuestRoute>
            <Register />
          </GuestRoute>
        }
      />
      <Route
        path="/forgot-password"
        element={
          <GuestRoute>
            <ForgotPassword />
          </GuestRoute>
        }
      />

      {/* ── Protected User Routes ── */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <Layout>
              <Dashboard />
            </Layout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/topup"
        element={
          <ProtectedRoute>
            <Layout>
              <TopUp />
            </Layout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/history"
        element={
          <ProtectedRoute>
            <Layout>
              <PaymentHistory />
            </Layout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/vehicles"
        element={
          <ProtectedRoute>
            <Layout>
              <Vehicles />
            </Layout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/simulate"
        element={
          <ProtectedRoute>
            <Layout>
              <SimulateToll />
            </Layout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <Layout>
              <Settings />
            </Layout>
          </ProtectedRoute>
        }
      />

      {/* ── Admin Routes ── */}
      <Route path="/admin/login" element={<AdminLogin />} />
      <Route
        path="/admin"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminDashboard />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/users"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminUsers />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/gates"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminGates />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/tariffs"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminTariffs />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/reports"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminReports />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/reports/gates/:gateId"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminGateActivity />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/attendants"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminAttendants />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/shifts"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminShifts />
            </Layout>
          </AdminProtectedRoute>
        }
      />

      <Route
        path="/admin/transactions"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminTransactions />
            </Layout>
          </AdminProtectedRoute>
        }
      />
      <Route
        path="/admin/gate-simulator"
        element={
          <AdminProtectedRoute>
            <Layout isAdmin>
              <AdminGateSimulator />
            </Layout>
          </AdminProtectedRoute>
        }
      />

      {/* ── Toll Attendant Routes ── */}
      <Route
        path="/attendant/display"
        element={
          <AttendantProtectedRoute>
            <LaneDisplay />
          </AttendantProtectedRoute>
        }
      />
      <Route path="/attendant/login" element={<AttendantLogin />} />
      <Route
        path="/attendant"
        element={
          <AttendantProtectedRoute>
            <Layout isAttendant>
              <AttendantConsole />
            </Layout>
          </AttendantProtectedRoute>
        }
      />
      <Route
        path="/attendant/history"
        element={
          <AttendantProtectedRoute>
            <Layout isAttendant>
              <AttendantHistory />
            </Layout>
          </AttendantProtectedRoute>
        }
      />
      <Route
        path="/attendant/settings"
        element={
          <AttendantProtectedRoute>
            <Layout isAttendant>
              <AttendantSettings />
            </Layout>
          </AttendantProtectedRoute>
        }
      />

      {/* ── Fallback ── */}
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}

export default App;
