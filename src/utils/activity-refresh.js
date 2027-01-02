// The list and the top bar share one cleanup request per signed-in account.
const pending = new Map();
const legacy = 'homestead-activity-auto-remove-completed';

export function activityPreference(user, storage = localStorage) {
  const key = legacy + ':' + encodeURIComponent(user?.id || 'local-owner');
  // Only carry the old browser-wide opt-in forward for the installation owner.
  if (user?.role === 'owner' && storage.getItem(key) == null && storage.getItem(legacy) === 'true') {
    storage.setItem(key, 'true');
    storage.removeItem(legacy);
  }
  return key;
}

export async function refreshActivity(key, summary = false, request = fetch, storage = localStorage) {
  const read = async () => {
    const response = await request('/api/activity' + (summary ? '?summary=1' : ''), {
      headers: { Accept: 'application/json' }, cache: 'no-store'
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.message || 'Unable to load activity.');
    return data;
  };
  const data = await read();
  const completed = summary ? data.completedCount > 0 : data.items?.some(item => item.status === 'completed');
  if (!completed || !key || storage.getItem(key) !== 'true') return data;
  if (!pending.has(key)) {
    const clean = async () => {
      const response = await request('/api/activity/cleanup-completed', { method: 'POST' });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.message || 'Unable to clear completed activity.');
    };
    pending.set(key, clean().finally(() => pending.delete(key)));
  }
  try { await pending.get(key); }
  catch (error) { return { ...data, cleanupError: error.message }; }
  // A job may have been retried while the original list was in flight.
  return read();
}
