import { FIELDS, clean, newId, readOnline, writeOnline, place, erCount, erFields, erNeeded, merge, describe } from './roster.js';
import { PUBLIC_KEY } from './key.js';

const FILE = 'https://api.github.com/repos/YBK1998/doctors-data/contents/doctors.csv';
const KEY = 'doctors-editor.key', DRAFT = 'doctors-editor.draft';
const SAVE_AFTER = 1200, RETRY_AFTER = 8000, DEFAULT_ER = 2, MAX_ER = 31;

// The English name is what the file stores and the PC tools expect.
const SPECIALITIES = {
  'Anesthesia': ['التخدير', 'Medical'],
  'Internal Medicine': ['الباطنية', 'Medical'],
  'Nephrology': ['الكلى', 'Medical'],
  'Pediatrics': ['الأطفال', 'Medical'],
  'Rheumatology': ['المفاصل', 'Medical'],
  'Psychiatry': ['النفسية', 'Medical'],
  'Family Medicine': ['طب الأسرة', 'Medical'],
  'Dermatology': ['الجلدية', 'Medical'],
  'Hematology': ['أمراض الدم', 'Medical'],
  'Cardiac Surgery': ['جراحة القلب', 'Surgical'],
  'General Surgery': ['الجراحة العامة', 'Surgical'],
  'ENT': ['الأنف والأذن والحنجرة', 'Surgical'],
  'Neurosurgery': ['الجملة العصبية', 'Surgical'],
  'Obstetrics & Gynecology': ['النسائية والتوليد', 'Surgical'],
  'Ophthalmology': ['العيون', 'Surgical'],
  'Orthopedics': ['الكسور', 'Surgical'],
  'Pediatric Surgery': ['جراحة الأطفال', 'Surgical'],
  'Plastic Surgery': ['جراحة التجميل', 'Surgical'],
  'Urology': ['البولية', 'Surgical'],
  'Emergency Medicine': ['طب الطوارئ', 'Medical'],
};
const STOPPED = 'الموقع متوقف مؤقتاً. أخبر المسؤول عن القائمة، وستبقى تغييراتك محفوظة على هذا الجهاز.';

const arabic = s => SPECIALITIES[s]?.[0] ?? (s || 'بلا اختصاص');

const $ = id => document.getElementById(id);
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let key = null;
let sha = null;       // version of the file `saved` came from
let saved = [];       // the list as it is on GitHub
let list = [];        // the list as it is on screen
let undos = [];
let adding = null;    // speciality whose add form is open
let draftEr = DEFAULT_ER;
let editing = null;   // id of the doctor in the sheet
let month = null;     // chosen in the toolbar; until then it is next month
let saveTimer = 0, saving = false, savedAt = 0, justAdded = null;

const same = (a, b) => a === b || writeOnline(a) === writeOnline(b);
const find = id => list.find(d => d.id === id);
const specialities = () => [...new Set([...list.map(d => d.speciality), ...Object.keys(SPECIALITIES)])];

/** For searching: ا/أ/إ/آ, ة/ه and ى/ي count as the same letter. */
const plain = s => clean(s).toLowerCase().replace(/[\u064b-\u0652\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

/* ---------------------------------------------------------------- GitHub */

class ApiError extends Error {
  constructor(status) { super(`GitHub answered ${status}`); this.status = status; }
}

async function api(init = {}) {
  const res = await fetch(FILE, {
    cache: 'no-store',
    ...init,
    headers: { Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!res.ok) throw new ApiError(res.status);
  return res.json();
}

const decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
const encode = text => btoa(Array.from(new TextEncoder().encode(text), b => String.fromCharCode(b)).join(''));

async function fetchList() {
  const file = await api();
  return { sha: file.sha, list: readOnline(decode(file.content)) };
}

/** Takes in the list on GitHub, keeping whatever was changed here and not saved yet. */
function takeIn(fresh, base, mine) {
  list = merge(base, mine, fresh.list, 'mine').list;
  saved = fresh.list;
  sha = fresh.sha;
  if (same(list, saved)) list = saved;
  keepDraft();
}

/** Unsaved changes survive a closed tab or a lost connection. */
const keepDraft = () => store.set(DRAFT, list === saved ? null : JSON.stringify({ base: saved, list }));

function readDraft() {
  try {
    const d = JSON.parse(store.get(DRAFT));
    return Array.isArray(d?.base) && Array.isArray(d?.list) ? d : null;
  } catch { return null; }
}

function scheduleSave(wait = SAVE_AFTER) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, wait);
}

async function save() {
  clearTimeout(saveTimer);
  if (saving || list === saved) return;
  if (same(list, saved)) { list = saved; keepDraft(); showState('حُفظت التغييرات', 'ok'); return; }
  saving = true;
  showState('جارٍ الحفظ…');
  let next = null;
  try {
    for (let attempt = 0; ; attempt++) {
      const sending = list;
      const lines = describe(saved, sending);
      const body = JSON.stringify({
        message: [`Website: ${lines.length} change${lines.length === 1 ? '' : 's'}`, '', ...lines.slice(0, 60)].join('\n'),
        content: encode(writeOnline(sending)),
        sha,
      });
      try {
        // keepalive lets the save finish when the page is closed; browsers cap it at 64 KB
        const done = await api({ method: 'PUT', body, keepalive: body.length < 60000 });
        sha = done.content.sha;
        saved = sending;
        savedAt = Date.now();
        break;
      } catch (e) {
        if (e.status !== 409 || attempt === 4) throw e;
        // The list was changed elsewhere: take that in and save again on top of it.
        await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
        const fresh = await fetchList();
        takeIn(fresh, saved, list);
        render();
        if (list === saved) break;
      }
    }
    keepDraft();
    if (list === saved) showState('حُفظت التغييرات', 'ok');
    else next = 0;
  } catch (e) {
    if (e.status === 401) {
      return PUBLIC_KEY ? openGate(STOPPED, false)
        : openGate('انتهت صلاحية الرابط. اطلب رابطاً جديداً، وستُحفظ تغييراتك عند فتحه على هذا الجهاز.');
    }
    if (e.status === 403 || e.status === 404) showState('لم تُحفظ التغييرات: هذا الرابط لا يسمح بالتعديل', 'bad');
    else {
      showState('لم تُحفظ التغييرات بعد. ستُعاد المحاولة تلقائياً', 'bad');
      next = RETRY_AFTER;
    }
  } finally {
    saving = false;
    if (next !== null) scheduleSave(next);
  }
}

/* ---------------------------------------------------------------- changes */

function commit(next, undo) {
  const last = undos.at(-1);
  // Several quick taps on + are one step back.
  const joins = undo?.kind === 'edit' && last?.kind === 'edit' && last.id === undo.id
    && Object.keys(last.was).join() === Object.keys(undo.was).join() && Date.now() - last.at < 2500;
  if (joins) last.at = Date.now();
  else if (undo) undos.push({ ...undo, at: Date.now() });
  list = next;
  keepDraft();
  render();
  scheduleSave();
}

function edit(id, values) {
  const d = find(id);
  const was = {};
  if (d) for (const [f, v] of Object.entries(values)) if (d[f] !== v) was[f] = d[f];
  if (!Object.keys(was).length) return;
  commit(list.map(x => (x.id === id ? { ...x, ...values } : x)), { kind: 'edit', id, was });
}

function remove(id) {
  const at = list.findIndex(d => d.id === id);
  if (at < 0) return;
  const doctor = list[at];
  commit(list.filter(d => d.id !== id), { kind: 'remove', doctor, at });
  toast(`حُذف ${doctor.name}`);
}

function add(speciality, name, gender, branch) {
  const doctor = {
    ...Object.fromEntries(FIELDS.map(f => [f, ''])),
    id: newId(), name, gender, speciality, medical_or_surgical: branch, ...erFields(draftEr),
  };
  justAdded = doctor.id;
  draftEr = DEFAULT_ER;
  commit(place(list, doctor), { kind: 'add', id: doctor.id });
  justAdded = null;
  toast(`أُضيف ${name}`);
}

function undo() {
  const step = undos.pop();
  if (!step) return;
  let next = list;
  if (step.kind === 'edit') next = list.map(d => (d.id === step.id ? { ...d, ...step.was } : d));
  if (step.kind === 'add') next = list.filter(d => d.id !== step.id);
  if (step.kind === 'remove') next = [...list.slice(0, step.at), step.doctor, ...list.slice(step.at)];
  commit(next, null);
  toast('تم التراجع', false);
}

const nameTaken = (name, except) => list.find(d => d.id !== except && clean(d.name) === name);

/* ---------------------------------------------------------------- list */

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v === undefined) continue;
    if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.filter(c => c !== null));
  return el;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

const erText = n => (n === null ? '؟' : n === 0 ? 'بلا' : String(n));

function stepper(n, minus, plus, who) {
  return h('span', { class: 'step', role: 'group', 'aria-label': `خفارات الطوارئ، ${who}` },
    h('button', { type: 'button', 'data-k': minus, 'aria-label': 'إنقاص', disabled: !n }, '−'),
    h('output', { class: n ? '' : 'none' }, erText(n)),
    h('button', { type: 'button', 'data-k': plus, 'aria-label': 'زيادة', disabled: n >= MAX_ER }, '+'));
}

const row = d => h('li', { class: d.id === justAdded ? 'row new' : 'row' },
  h('button', { type: 'button', class: 'del', 'data-k': `del:${d.id}`, 'aria-label': `حذف ${d.name}` }, icon('trash')),
  h('button', { type: 'button', class: 'who', 'data-k': `open:${d.id}`, 'aria-label': `تعديل ${d.name}` },
    h('bdi', {}, d.name), d.Notes ? h('bdi', { class: 'note' }, d.Notes) : null),
  stepper(erCount(d), `less:${d.id}`, `more:${d.id}`, d.name));

function addForm(speciality, doctors) {
  const branches = new Set(doctors.map(d => d.medical_or_surgical));
  return h('form', { class: 'new-form', id: 'new-form' },
    h('input', { id: 'new-name', placeholder: 'اسم الطبيب', 'aria-label': 'اسم الطبيب', autocomplete: 'off', enterkeyhint: 'done' }),
    h('p', { class: 'error', id: 'new-error', role: 'alert' }),
    branches.size > 1
      ? h('select', { id: 'new-branch', 'aria-label': 'الفرع' },
        h('option', { value: 'Medical' }, 'باطني (أصفر)'), h('option', { value: 'Surgical' }, 'جراحي (أخضر)'))
      : null,
    h('div', { class: 'line' }, h('span', {}, 'خفارات الطوارئ'), stepper(draftEr, 'new-less:', 'new-more:', 'الطبيب الجديد')),
    h('div', { class: 'two' },
      h('button', { type: 'button', class: 'primary', 'data-k': 'add:Male' }, 'إضافة طبيب'),
      h('button', { type: 'button', class: 'primary', 'data-k': 'add:Female' }, 'إضافة طبيبة')),
    h('button', { type: 'button', class: 'close', 'data-k': 'add-close:' }, 'إغلاق'));
}

function render() {
  const typed = { name: $('new-name')?.value ?? '', branch: $('new-branch')?.value };
  const focused = document.activeElement?.id || document.activeElement?.dataset?.k;
  const wanted = plain($('search').value), only = $('pick').value;

  const all = specialities();
  $('pick').replaceChildren(h('option', { value: '' }, 'كل الأقسام'), ...all.map(s => h('option', { value: s }, arabic(s))));
  $('pick').value = all.includes(only) ? only : '';

  const groups = all.filter(s => !$('pick').value || s === $('pick').value).map(s => {
    const doctors = list.filter(d => d.speciality === s);
    const shown = wanted ? doctors.filter(d => plain(d.name).includes(wanted)) : doctors;
    if (wanted && !shown.length && adding !== s) return null;
    return h('section', { class: 'group' },
      h('header', {},
        h('h2', {}, arabic(s)), h('span', { class: 'count' }, String(doctors.length)),
        h('button', { type: 'button', class: 'add', 'data-k': `add-open:${s}`, 'aria-label': `إضافة إلى ${arabic(s)}` }, '+ إضافة')),
      shown.length ? h('ul', {}, ...shown.map(row)) : h('p', { class: 'empty' }, wanted ? 'لا نتائج هنا.' : 'لا يوجد أطباء في هذا الاختصاص.'),
      adding === s ? addForm(s, doctors) : null);
  }).filter(Boolean);
  $('groups').replaceChildren(...(groups.length ? groups : [h('p', { class: 'empty' }, 'لا يوجد طبيب بهذا الاسم.')]));

  renderToolbar();
  $('undo').disabled = !undos.length;
  if ($('new-name')) $('new-name').value = typed.name;
  if ($('new-branch') && typed.branch) $('new-branch').value = typed.branch;
  if (focused) ($(focused) ?? document.querySelector(`[data-k="${CSS.escape(focused)}"]`))?.focus({ preventScroll: true });
  if (editing) fillSheet();
}

/** The totals for the chosen month. Part of every render, so they follow each change. */
function renderToolbar() {
  const now = new Date(), thisMonth = now.getMonth() + 1;
  const m = month ?? (thisMonth % 12) + 1;
  // A month that has passed this year means next year's; it matters for February.
  const needed = erNeeded(now.getFullYear() + (m < thisMonth ? 1 : 0), m);
  const total = list.reduce((sum, d) => sum + (erCount(d) ?? 0), 0);
  const of = branch => list.filter(d => d.medical_or_surgical === branch).length;
  if (!$('month').options.length) $('month').append(...Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1))));
  $('month').value = String(m);
  $('n-all').textContent = list.length;
  $('n-medical').textContent = of('Medical');
  $('n-surgical').textContent = of('Surgical');
  $('n-er').textContent = `${total} / ${needed}`;
  $('er-gap').textContent = total === needed ? 'الخفارات مكتملة' : total < needed ? `الخفارات: ينقص ${needed - total}` : `الخفارات: تزيد ${total - needed}`;
  $('ers').className = total === needed ? 'full' : total > needed ? 'over' : '';
}

const bump = (d, by) => edit(d.id, erFields(Math.min(MAX_ER, Math.max(0, (erCount(d) ?? 0) + by))));

const actions = {
  del: remove,
  open: openSheet,
  less: id => bump(find(id), -1),
  more: id => bump(find(id), 1),
  'new-less': () => { draftEr = Math.max(0, draftEr - 1); render(); },
  'new-more': () => { draftEr = Math.min(MAX_ER, draftEr + 1); render(); },
  'add-open': s => {
    if (adding !== s) { if ($('new-name')) $('new-name').value = ''; draftEr = DEFAULT_ER; }
    adding = s;
    render();
    $('new-name').focus({ preventScroll: true });
    $('new-form').scrollIntoView({ block: 'center' });
  },
  'add-close': () => { adding = null; render(); },
  add: gender => {
    const name = clean($('new-name').value);
    const taken = nameTaken(name);
    $('new-error').textContent = !name ? 'اكتب الاسم أولاً.' : taken ? `هذا الاسم موجود في ${arabic(taken.speciality)}.` : '';
    if (name && !taken) {
      const branch = $('new-branch')?.value ?? list.find(d => d.speciality === adding)?.medical_or_surgical ?? SPECIALITIES[adding]?.[1] ?? '';
      $('new-name').value = '';
      add(adding, name, gender, branch);
      $('new-form').scrollIntoView({ block: 'center' });
    }
    $('new-name').focus({ preventScroll: true });
  },
};

$('groups').addEventListener('click', e => {
  const k = e.target.closest('[data-k]')?.dataset.k;
  if (!k) return;
  const cut = k.indexOf(':');
  actions[k.slice(0, cut)](k.slice(cut + 1));
});
$('groups').addEventListener('submit', e => {
  e.preventDefault();
  $('new-error').textContent = clean($('new-name').value) ? 'اختر: إضافة طبيب أو إضافة طبيبة.' : 'اكتب الاسم أولاً.';
});
$('search').addEventListener('input', () => { if ($('search').value) $('pick').value = ''; render(); });
$('pick').addEventListener('change', () => { $('search').value = ''; render(); scrollTo(0, 0); });
$('undo').addEventListener('click', undo);
$('month').addEventListener('change', () => { month = Number($('month').value); renderToolbar(); });

/* ---------------------------------------------------------------- edit sheet */

const form = $('edit');

function openSheet(id) {
  editing = id;
  $('name-error').textContent = '';
  const d = find(id);
  form.elements.name.value = d.name;
  form.elements.Notes.value = d.Notes;
  fillSheet();
  $('sheet').showModal();
  // The keyboard should not jump up; the ER buttons are what is usually wanted.
  form.querySelector('[data-er="1"]').focus({ preventScroll: true });
}

/** Everything but the two text boxes, which keep what is being typed. */
function fillSheet() {
  const d = find(editing);
  if (!d) return $('sheet').close(); // removed elsewhere
  const el = form.elements;
  el.speciality.replaceChildren(...specialities().map(s => h('option', { value: s }, arabic(s))));
  el.speciality.value = d.speciality;
  el.gender.value = d.gender;
  el.medical_or_surgical.value = d.medical_or_surgical;
  el.covers_both_colours.checked = d.covers_both_colours.toLowerCase() === 'yes';
  $('er-now').textContent = erText(erCount(d));
  $('er-now').className = erCount(d) ? '' : 'none';
}

/** Applies what is in the form. False if the name cannot be used. */
function readSheet() {
  const d = find(editing);
  if (!d) return true;
  const el = form.elements;
  const name = clean(el.name.value);
  const taken = nameTaken(name, d.id);
  const bad = !name ? 'لا يمكن ترك الاسم فارغاً.' : taken ? `هذا الاسم موجود في ${arabic(taken.speciality)}.` : '';
  $('name-error').textContent = bad;
  const both = d.covers_both_colours.toLowerCase() === 'yes';
  edit(d.id, {
    name: bad || name === clean(d.name) ? d.name : name,
    gender: el.gender.value || d.gender,
    speciality: el.speciality.value,
    medical_or_surgical: el.medical_or_surgical.value || d.medical_or_surgical,
    covers_both_colours: el.covers_both_colours.checked === both ? d.covers_both_colours : both ? '' : 'yes',
    Notes: clean(el.Notes.value),
  });
  return !bad;
}

form.addEventListener('change', e => {
  if (e.target.name === 'speciality') {
    const branches = new Set(list.filter(d => d.speciality === e.target.value).map(d => d.medical_or_surgical));
    const usual = branches.size === 1 ? [...branches][0] : branches.size === 0 && SPECIALITIES[e.target.value]?.[1];
    if (usual) form.elements.medical_or_surgical.value = usual;
  }
  readSheet();
});
form.addEventListener('submit', e => { if (!readSheet()) { e.preventDefault(); form.elements.name.focus(); } });
form.addEventListener('click', e => {
  const by = Number(e.target.dataset.er);
  if (by) bump(find(editing), by);
});
$('sheet').addEventListener('close', () => { readSheet(); editing = null; });
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) $('sheet').close(); });
$('sheet-delete').addEventListener('click', () => {
  const id = editing;
  readSheet();
  editing = null;
  $('sheet').close();
  remove(id);
});

/* ---------------------------------------------------------------- notices */

let toastTimer = 0, stateTimer = 0;
function toast(text, canUndo = true) {
  $('toast-text').textContent = text;
  $('toast-undo').hidden = !canUndo;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, canUndo ? 7000 : 2000);
}
$('toast-undo').addEventListener('click', undo);

function showState(text, kind = '') {
  $('state').textContent = text;
  $('state').className = kind;
  $('state').hidden = false;
  clearTimeout(stateTimer);
  if (kind === 'ok') stateTimer = setTimeout(() => { $('state').hidden = true; }, 1800);
}

/* ---------------------------------------------------------------- start */

function show(view) {
  for (const id of ['list-view', 'gate', 'loading']) $(id).hidden = id !== view;
  if (view !== 'list-view') $('state').hidden = $('toast').hidden = true;
}

function openGate(text, askKey = true) {
  if ($('sheet').open) $('sheet').close();
  $('gate-text').textContent = text;
  $('gate-form').hidden = !askKey;
  $('retry').hidden = askKey;
  show('gate');
}

/** The key from a link, or typed by itself. */
const keyFrom = text => (/#k=([^&\s]+)/.exec(text)?.[1] ?? text).trim();

async function start() {
  key = PUBLIC_KEY || (store.get(KEY) ?? key);
  if (!key) return openGate('افتح الرابط الذي أُرسل إليك، أو الصقه هنا.');
  show('loading');
  try {
    const fresh = await fetchList();
    const draft = readDraft();
    takeIn(fresh, draft?.base ?? fresh.list, draft?.list ?? fresh.list);
    show('list-view');
    render();
    if (list !== saved) save();
  } catch (e) {
    if (PUBLIC_KEY && [401, 403, 404].includes(e.status)) openGate(STOPPED, false);
    else if (e.status === 401) openGate('انتهت صلاحية الرابط. اطلب رابطاً جديداً ثم افتحه، أو الصقه هنا.');
    else if (e.status === 403 || e.status === 404) openGate('هذا الرابط لا يفتح القائمة. تأكد من نسخه كاملاً، أو اطلب رابطاً جديداً.');
    else if (e instanceof TypeError || e.status) openGate('تعذر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.', false);
    else { console.error(e); openGate('تعذرت قراءة القائمة. أخبر من أرسل إليك الرابط.', false); }
  }
}

/** Takes the key out of the address, so it is not left in the history or in a screenshot. */
function takeKeyFromAddress() {
  if (!location.hash.startsWith('#k=')) return false;
  if (!PUBLIC_KEY) {
    key = keyFrom(location.hash);
    store.set(KEY, key);
  }
  history.replaceState(null, '', location.pathname);
  return true;
}

$('gate-form').addEventListener('submit', e => {
  e.preventDefault();
  key = keyFrom($('key').value);
  store.set(KEY, key);
  $('key').value = '';
  start();
});
$('retry').addEventListener('click', start);
addEventListener('hashchange', () => { if (takeKeyFromAddress()) start(); });
addEventListener('online', () => { if (list !== saved) save(); });

document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return save();
  // Back on the page: show what was changed elsewhere, unless something is in progress here.
  if ($('list-view').hidden || saving || list !== saved || editing || Date.now() - savedAt < 10000) return;
  const before = list;
  try {
    const fresh = await fetchList();
    if (list === before && !saving && fresh.sha !== sha) { takeIn(fresh, list, list); undos = []; render(); }
  } catch { /* the next save or visit reports it */ }
});

takeKeyFromAddress();
start();
