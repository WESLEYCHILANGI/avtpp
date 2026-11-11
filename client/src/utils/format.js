// Middle-endian (MM/DD/YYYY) date formatting — compact so it fits table columns.

export function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
}

export function formatTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

// Minutes -> "7h 05m"
export function formatDuration(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function formatMoney(value) {
  return `K${(Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const VEHICLE_CLASS_LABELS = {
  Class1_Motorcycle: 'Class 1 · Motorcycle',
  Class2_LightVehicle: 'Class 2 · Light Vehicle',
  Class3_Minibus: 'Class 3 · Minibus',
  Class4_HeavyBus: 'Class 4 · Heavy Bus',
  Class5_LightTruck: 'Class 5 · Light Truck',
  Class6_HeavyTruck: 'Class 6 · Heavy Truck',
};

export function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', {
    month: '2-digit', day: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}
