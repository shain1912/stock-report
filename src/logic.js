// Pure logic: parsing free-text entries and building the daily report.

export const TYPES = {
  in: { label: '입고', color: '#16a34a' },
  out: { label: '출고', color: '#dc2626' },
  stock: { label: '재고', color: '#2563eb' },
  memo: { label: '메모', color: '#6b7280' },
};

const TYPE_WORDS = {
  입고: 'in', in: 'in',
  출고: 'out', out: 'out',
  재고: 'stock', stock: 'stock',
  메모: 'memo', memo: 'memo',
};

const QTY_RE = /^(\d+(?:\.\d+)?)([^\d\s#]*)$/;

export function dateKey(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function extractTags(text) {
  return (text.match(/#[^\s#]+/g) || []).map((t) => t.slice(1));
}

// "입고 사과 10박스 #거래처A" -> { type: 'in', item: '사과', qty: 10, unit: '박스' }
// forcedType overrides the detected type ('auto' or undefined = detect).
export function parseEntry(raw, forcedType) {
  const text = raw.trim();
  const words = text.split(/\s+/).filter((w) => w && !w.startsWith('#'));
  let type = null;
  if (words.length && TYPE_WORDS[words[0].toLowerCase()]) {
    type = TYPE_WORDS[words.shift().toLowerCase()];
  }
  let qty = null;
  let unit = '';
  const last = words[words.length - 1];
  const m = last && QTY_RE.exec(last);
  if (m && words.length > 1) {
    qty = Number(m[1]);
    unit = m[2];
    words.pop();
  }
  if (forcedType && forcedType !== 'auto') type = forcedType;
  if (!type) type = qty == null ? 'memo' : 'stock';
  if (type !== 'memo' && qty == null) type = 'memo';
  const item = type === 'memo' ? '' : words.join(' ');
  return { type, item, qty: type === 'memo' ? null : qty, unit, text, tags: extractTags(text) };
}

// Merge the server's live list into local entries.
// - local entries the server has -> marked synced
// - server entries missing locally (other phone, restore) -> added, unless deleted here
// - synced local entries the server no longer has (deleted elsewhere) -> removed
// - unsynced local entries are always kept
export function mergeRemote(local, remote, pendingDeletes = []) {
  const remoteIds = new Set(remote.map((r) => r.id));
  const localIds = new Set(local.map((e) => e.id));
  const deleted = new Set(pendingDeletes);
  const kept = local
    .filter((e) => !e.synced || remoteIds.has(e.id))
    .map((e) => (remoteIds.has(e.id) ? { ...e, synced: true } : e));
  const added = remote
    .filter((r) => !localIds.has(r.id) && !deleted.has(r.id))
    .map((r) => ({ ...r, qty: r.qty == null ? null : Number(r.qty), ts: Number(r.ts), tags: r.tags || [], synced: true }));
  return [...kept, ...added];
}

export function buildReport(entries, day) {
  const list = entries.filter((e) => dateKey(e.ts) === day).sort((a, b) => a.ts - b.ts);
  const items = new Map();
  const memos = [];
  const tagCount = new Map();

  for (const e of list) {
    for (const t of e.tags || []) tagCount.set(t, (tagCount.get(t) || 0) + 1);
    if (e.type === 'memo') {
      memos.push(e);
      continue;
    }
    const row = items.get(e.item) || { item: e.item, unit: e.unit, in: 0, out: 0, stock: null };
    if (!row.unit && e.unit) row.unit = e.unit;
    if (e.type === 'in') row.in += e.qty;
    if (e.type === 'out') row.out += e.qty;
    if (e.type === 'stock') row.stock = e.qty; // latest count wins
    items.set(e.item, row);
  }

  const rows = [...items.values()].sort((a, b) => a.item.localeCompare(b.item, 'ko'));
  const tags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]);
  const totals = {
    entries: list.length,
    in: rows.reduce((s, r) => s + r.in, 0),
    out: rows.reduce((s, r) => s + r.out, 0),
  };
  return { day, list, rows, memos, tags, totals };
}

const fmtTime = (ts) => {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const q = (n, unit) => (n == null ? '-' : `${n}${unit || ''}`);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function reportSubject(r) {
  return `[일일보고] ${r.day} 재고 현황 (${r.totals.entries}건)`;
}

export function reportText(r) {
  const out = [];
  out.push(`■ ${r.day} 일일보고`);
  out.push(`총 ${r.totals.entries}건 · 입고 ${r.totals.in} · 출고 ${r.totals.out}`);
  out.push('');
  out.push('[품목별 현황]');
  if (!r.rows.length) out.push('- 없음');
  for (const x of r.rows) {
    out.push(`- ${x.item}: 입고 ${q(x.in, x.unit)} / 출고 ${q(x.out, x.unit)} / 재고 ${q(x.stock, x.unit)}`);
  }
  out.push('');
  out.push('[메모·특이사항]');
  if (!r.memos.length) out.push('- 없음');
  for (const m of r.memos) out.push(`- ${fmtTime(m.ts)} ${m.text}`);
  if (r.tags.length) {
    out.push('');
    out.push('[키워드] ' + r.tags.map(([t, n]) => `#${t}(${n})`).join(' '));
  }
  out.push('');
  out.push('[전체 기록]');
  for (const e of r.list) out.push(`${fmtTime(e.ts)} [${TYPES[e.type].label}] ${e.text}`);
  return out.join('\n');
}

export function reportHtml(r) {
  const td = 'style="border:1px solid #ddd;padding:6px 10px"';
  const rows = r.rows.length
    ? r.rows.map((x) => `<tr><td ${td}>${esc(x.item)}</td><td ${td}>${q(x.in, x.unit)}</td><td ${td}>${q(x.out, x.unit)}</td><td ${td}><b>${q(x.stock, x.unit)}</b></td></tr>`).join('')
    : `<tr><td ${td} colspan="4">없음</td></tr>`;
  const memos = r.memos.length
    ? r.memos.map((m) => `<li>${fmtTime(m.ts)} ${esc(m.text)}</li>`).join('')
    : '<li>없음</li>';
  const tags = r.tags.length ? `<p><b>키워드</b> ${r.tags.map(([t, n]) => `#${esc(t)}(${n})`).join(' ')}</p>` : '';
  const log = r.list.map((e) => `<li>${fmtTime(e.ts)} [${TYPES[e.type].label}] ${esc(e.text)}</li>`).join('');
  return `<h2>${r.day} 일일보고</h2>
<p>총 ${r.totals.entries}건 · 입고 ${r.totals.in} · 출고 ${r.totals.out}</p>
<h3>품목별 현황</h3>
<table style="border-collapse:collapse"><tr><th ${td}>품목</th><th ${td}>입고</th><th ${td}>출고</th><th ${td}>재고</th></tr>${rows}</table>
<h3>메모·특이사항</h3><ul>${memos}</ul>${tags}
<h3>전체 기록</h3><ul>${log}</ul>`;
}
