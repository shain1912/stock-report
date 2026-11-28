// Supabase sync over plain fetch (no SDK dependency).
// The publishable key is meant to ship in apps; the table itself is closed and
// only reachable through the stock_sync / stock_list RPCs, scoped by sync code.

export const SUPABASE_URL = 'https://pzudtqscufvvjkivxlwu.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_cEAqVLCmyRazDIFcNOWiYQ_MMTlBwZe';

async function rpc(fn, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`${fn} ${res.status}: ${await res.text()}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function makeSyncCode() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 12; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

// Upload unsynced entries + pending deletions, then fetch the full live list.
export async function syncWithCloud(code, unsynced, deletedIds) {
  const payload = unsynced.map(({ id, ts, type, item, qty, unit, text, tags }) => ({ id, ts, type, item, qty, unit, text, tags }));
  await rpc('stock_sync', { p_code: code, p_entries: payload, p_deleted: deletedIds });
  return rpc('stock_list', { p_code: code });
}
