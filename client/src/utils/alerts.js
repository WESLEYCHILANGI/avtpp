// Audible payment alerts for the toll attendant console.
// The preference is per device (a booth terminal), so it lives in localStorage.

const KEY = 'avtpp_attendant_sound';
export const SOUND_OPTIONS = [
  { key: 'off', label: 'Off' },
  { key: 'declined', label: 'Declined only' },
  { key: 'all', label: 'All payments' },
];

export function getSoundPref() {
  try {
    const v = localStorage.getItem(KEY);
    return SOUND_OPTIONS.some(o => o.key === v) ? v : 'declined';
  } catch {
    return 'declined';
  }
}

export function setSoundPref(value) {
  try { localStorage.setItem(KEY, value); } catch { /* storage unavailable */ }
}

let ctx = null;
function tone(freq, start, duration) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + duration + 0.02);
}

// kind: 'paid' (one short rising chime) | 'declined' (two low tones)
export function playAlert(kind, pref = getSoundPref()) {
  if (pref === 'off' || (pref === 'declined' && kind !== 'declined')) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = ctx || new AudioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    if (kind === 'declined') {
      tone(330, 0, 0.22);
      tone(262, 0.28, 0.32);
    } else {
      tone(660, 0, 0.12);
      tone(880, 0.12, 0.18);
    }
  } catch { /* audio unavailable */ }
}
