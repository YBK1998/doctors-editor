// The doctor list as data: CSV, three-way merge and row placement.
// Used by the page (app.js) and by the sync script on the PC, so both follow the same rules.

/** Columns the page can see. The other columns never leave the PC. */
export const FIELDS = [
  'name', 'gender', 'medical_or_surgical', 'speciality',
  'should_have_er', 'er_count_range', 'covers_both_colours', 'Notes',
];

/** Same cleaning as the PC tools: no direction marks, single spaces. */
export const clean = s => String(s ?? '').replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();

export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join('');

/** Reads CSV text into { bom, eol, headers, rows }, with rows as arrays of cells. */
export function parseCsv(text) {
  const bom = text.startsWith('\ufeff');
  if (bom) text = text.slice(1);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const rows = [];
  let row = [], cell = '', quoted = false;
  const endRow = () => { row.push(cell); rows.push(row); row = []; cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') endRow();
    else if (c === '\r' && text[i + 1] === '\n') { /* the \n ends the row */ }
    else cell += c;
  }
  if (quoted) throw new Error('A quoted cell in the CSV is never closed');
  if (cell !== '' || row.length) endRow();
  const headers = (rows.shift() ?? []).map(h => h.trim());
  const filled = rows.filter(r => r.some(c => c.trim() !== ''));
  for (const r of filled) while (r.length < headers.length) r.push('');
  return { bom, eol, headers, rows: filled };
}

const quote = c => (/[",\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c);

export const writeCsv = ({ bom, eol, headers, rows }) =>
  (bom ? '\ufeff' : '') + [headers, ...rows].map(r => r.map(quote).join(',') + eol).join('');

/** The online file: an id column, then FIELDS. Returns a list of { id, name, gender, … }. */
export function readOnline(text) {
  const { headers, rows } = parseCsv(text);
  for (const h of ['id', ...FIELDS]) if (!headers.includes(h)) throw new Error(`Column '${h}' is missing`);
  return rows.map(r => Object.fromEntries(['id', ...FIELDS].map(h => [h, r[headers.indexOf(h)].trim()])));
}

export const writeOnline = list => writeCsv({
  bom: false, eol: '\n', headers: ['id', ...FIELDS], rows: list.map(d => ['id', ...FIELDS].map(h => d[h])),
});

/** Puts a doctor after the last one of the same speciality, or at the end. */
export function place(list, doctor) {
  const at = list.findLastIndex(d => d.speciality === doctor.speciality);
  return at < 0 ? [...list, doctor] : [...list.slice(0, at + 1), doctor, ...list.slice(at + 1)];
}

/** Yes/No and the number are one decision: 0 means no ER. The number is always a single one, never a range. */
export const erFields = n => ({ should_have_er: n > 0 ? 'Yes' : 'No', er_count_range: String(n) });

/** The number of ERs, 0 for a doctor without any, null if it was never set. */
export function erCount(d) {
  if (d.should_have_er.toLowerCase() === 'no') return 0;
  const n = d.er_count_range.match(/\d+/g)?.at(-1);
  return n === undefined ? null : Number(n);
}

/** What a month needs: 2 doctors in each of the first three segments and 1 at night, every day. */
const ER_PER_DAY = 7;
export const erNeeded = (year, month) => new Date(year, month, 0).getDate() * ER_PER_DAY;

/**
 * Three-way merge by id. `base` is what both sides last agreed on.
 * A change made on one side only is taken. Where both changed the same thing differently,
 * `prefer` ('mine' or 'theirs') decides, and the clash is listed in `conflicts`.
 */
export function merge(base, mine, theirs, prefer = 'mine') {
  const byId = list => new Map(list.map(d => [d.id, d]));
  const [b, m, t] = [base, mine, theirs].map(byId);
  const conflicts = [];
  const changed = (was, now) => FIELDS.some(f => was[f] !== now[f]);

  const mergeOne = id => {
    const [was, a, z] = [b.get(id), m.get(id), t.get(id)];
    if (a && z) {
      const out = { id };
      for (const f of FIELDS) {
        const old = was?.[f];
        if (a[f] === z[f] || z[f] === old) out[f] = a[f];
        else if (a[f] === old) out[f] = z[f];
        else {
          conflicts.push({ name: a.name, field: f, mine: a[f], theirs: z[f] });
          out[f] = prefer === 'mine' ? a[f] : z[f];
        }
      }
      return out;
    }
    const kept = a ?? z;
    if (!was) return kept; // added on one side
    if (!changed(was, kept)) return null; // removed on the other side
    conflicts.push({ name: was.name, field: null, mine: a ? 'changed' : 'removed', theirs: z ? 'changed' : 'removed' });
    return (prefer === 'mine') === Boolean(a) ? kept : null;
  };

  let list = mine.map(d => mergeOne(d.id)).filter(Boolean);
  for (const d of theirs) {
    if (m.has(d.id)) continue;
    const kept = mergeOne(d.id);
    if (kept) list = place(list, kept);
  }
  return { list, conflicts };
}

/** Plain lines saying what differs, for commit messages and the sync window. */
export function describe(before, after) {
  const old = new Map(before.map(d => [d.id, d]));
  const now = new Set(after.map(d => d.id));
  const lines = before.filter(d => !now.has(d.id)).map(d => `Removed ${d.name} (${d.speciality})`);
  for (const d of after) {
    const was = old.get(d.id);
    if (!was) lines.push(`Added ${d.name} (${d.speciality}, ER ${d.er_count_range || '-'})`);
    else for (const f of FIELDS) {
      if (was[f] !== d[f]) lines.push(`${was.name}: ${f} ${was[f] || '(empty)'} -> ${d[f] || '(empty)'}`);
    }
  }
  return lines;
}

/** Names used by more than one doctor. */
export function repeated(list) {
  const seen = new Set();
  return list.map(d => clean(d.name)).filter(n => seen.size === seen.add(n).size);
}
