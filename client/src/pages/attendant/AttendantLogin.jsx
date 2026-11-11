import { useState, useEffect } from 'react';
import StaffSignIn from '../../components/StaffSignIn';
import { formatDateTime, formatDuration, formatMoney } from '../../utils/format';

export default function AttendantLogin() {
  // Summary of the shift that was just clocked out (set by the sign-out action).
  const [clockedOut] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('avtpp_last_clockout') || 'null'); } catch { return null; }
  });
  useEffect(() => {
    try { sessionStorage.removeItem('avtpp_last_clockout'); } catch { /* storage unavailable */ }
  }, []);

  const notice = clockedOut ? (
    <div className="alert alert-success auth-clockout" id="clockout-summary" role="status">
      <div>
        <strong>Clocked out at {formatDateTime(clockedOut.ClockOut)}</strong>
        <p>
          Shift length {formatDuration(clockedOut.durationMinutes)} · {clockedOut.completedCount} toll{clockedOut.completedCount !== 1 ? 's' : ''} confirmed · {formatMoney(clockedOut.collected)} collected
        </p>
      </div>
    </div>
  ) : null;

  return <StaffSignIn role="attendant" notice={notice} />;
}
