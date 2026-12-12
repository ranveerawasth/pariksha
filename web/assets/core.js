// Pariksha — shared helpers for every page.

/* ---------------- API (Vercel proxy → n8n webhooks) ---------------- */

export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const FRIENDLY = {
  'Error in workflow': 'The n8n workflow failed. Open the execution log in n8n to see which node broke.',
  'Workflow could not be started!': 'n8n could not start the workflow. Is it activated?',
};

export async function api(op, body, { timeout = 120000 } = {}) {
  const method = body === undefined ? 'GET' : 'POST';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(`/api/n8n?op=${encodeURIComponent(op)}`, {
      method,
      headers: method === 'POST' ? { 'content-type': 'application/json' } : {},
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (err) {
    throw new ApiError(err.name === 'AbortError' ? 'This took too long and was stopped. Try again with fewer chapters or marks.' : 'Could not reach the Pariksha server.', 0);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text.slice(0, 300) }; }
  if (!res.ok || data.ok === false) {
    const raw = data.error || data.message || `Server error (${res.status})`;
    throw new ApiError(FRIENDLY[raw] || raw, res.status, data);
  }
  return data;
}

/* ---------------- DOM ---------------- */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** h('div', {class: 'x', onclick}, 'text', child) — never parses HTML, so model output stays text. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  arrow: ['M4 12h15M13 6l6 6-6 6'],
  check: ['M4 12.5l5 5L20 6.5'],
  book: ['M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z'],
  download: ['M12 4v12M6 11l6 6 6-6M4 21h16'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6'],
  upload: ['M12 20V8M6 13l6-6 6 6M4 4h16'],
  file: ['M6 3h8l4 4v14H6zM14 3v4h4'],
  trash: ['M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'],
  x: ['M6 6l12 12M18 6L6 18'],
  print: ['M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z'],
};

export function icon(name, { size = 18, stroke = 3, color = 'currentColor' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', color);
  svg.setAttribute('stroke-width', stroke);
  svg.setAttribute('stroke-linecap', 'square');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

/** Minimal, safe markdown: paragraphs, bullet/numbered lists, **bold**, `code` and $formula$. */
export function rich(text) {
  const frag = document.createDocumentFragment();
  const blocks = String(text ?? '').replace(/\r/g, '').trim().split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    if (!lines.length) continue;
    const bullet = /^\s*([-*•]|\d+[.)])\s+/;
    if (lines.every((l) => bullet.test(l))) {
      const list = document.createElement(/^\s*\d/.test(lines[0]) ? 'ol' : 'ul');
      for (const l of lines) list.append(inline(document.createElement('li'), l.replace(bullet, '')));
      frag.append(list);
      continue;
    }
    const p = document.createElement('p');
    lines.forEach((l, i) => {
      if (i) p.append(document.createElement('br'));
      const heading = l.match(/^#{1,4}\s+(.*)$/);
      if (heading) p.append(h('strong', {}, heading[1]));
      else inline(p, l);
    });
    frag.append(p);
  }
  return frag;
}

function inline(parent, text) {
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\$[^$\n]+\$|\\\([^)]*\\\))/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) parent.append(h('strong', {}, tok.slice(2, -2)));
    else parent.append(h('span', { class: 'formula' }, tok.replace(/^(`|\$|\\\()|(`|\$|\\\))$/g, '')));
    last = m.index + tok.length;
  }
  if (last < text.length) parent.append(text.slice(last));
  return parent;
}

/* ---------------- feedback ---------------- */

export function toast(message, kind = '') {
  let wrap = $('.toasts');
  if (!wrap) {
    wrap = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(wrap);
  }
  const t = h('div', { class: `toast ${kind}` }, message);
  wrap.append(t);
  setTimeout(() => t.remove(), kind === 'bad' ? 9000 : 5000);
}

export function setBusy(button, busy, busyLabel) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.dataset.label || button.innerHTML;
    button.disabled = true;
    button.replaceChildren(h('span', { class: 'spin', 'aria-hidden': 'true' }), busyLabel || 'Working…');
  } else {
    button.disabled = false;
    if (button.dataset.label) button.innerHTML = button.dataset.label;
    delete button.dataset.label;
  }
}

/* ---------------- storage (per-browser conveniences only) ---------------- */

export const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(`pariksha:${key}`);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`pariksha:${key}`, JSON.stringify(value)); return true; } catch { return false; }
  },
};

export function sessionId() {
  let id = store.get('session');
  if (!id) {
    id = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    store.set('session', id);
  }
  return id;
}

export function downloadBase64(b64, filename, mime = 'application/pdf') {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function printHtml(html) {
  const frame = h('iframe', { title: 'Print preview', style: { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' } });
  document.body.append(frame);
  frame.srcdoc = html;
  frame.addEventListener('load', () => {
    setTimeout(() => {
      frame.contentWindow.focus();
      frame.contentWindow.print();
      setTimeout(() => frame.remove(), 2000);
    }, 900);
  });
}

export const fmtDate = (iso) => {
  try { return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; }
};

export function params() {
  return Object.fromEntries(new URLSearchParams(location.search));
}

/* ---------------- backend status pill ---------------- */

export async function initStatus() {
  const pill = $('.status-pill');
  if (!pill) return null;
  const label = $('.status-text', pill);
  const set = (cls, text, title) => {
    pill.className = `status-pill ${cls}`;
    label.textContent = text;
    pill.title = title || text;
  };
  set('is-wait', 'CHECKING…');
  try {
    const health = await api('health', undefined, { timeout: 15000 });
    const layaUp = health.laya?.status === 'ok';
    set(layaUp ? 'is-ok' : 'is-warn', layaUp ? 'N8N · LAYA ONLINE' : 'N8N ONLINE · LAYA OFF',
      layaUp ? `Laya models loaded: ${(health.laya.loaded || []).join(', ') || 'lazy'}` : 'Laya is not running, so intent falls back to the LLM classifier.');
    return health;
  } catch (err) {
    set('is-bad', 'BACKEND OFFLINE', err.message);
    return null;
  }
}

/* ---------------- NCERT catalog (rationalised 2023-24 syllabus) ---------------- */

const ch = (list, book) => list.map((name, i) => ({ id: `${book ? book[0] : ''}${i + 1}`, no: i + 1, name, book }));

export const SUBJECTS = ['Science', 'Mathematics', 'Social Science', 'English', 'Hindi'];
export const SUBJECT_LABEL = { Hindi: 'हिन्दी (Course A)' };

export const CATALOG = {
  10: {
    Science: ch(['Chemical Reactions and Equations', 'Acids, Bases and Salts', 'Metals and Non-metals', 'Carbon and its Compounds', 'Life Processes', 'Control and Coordination', 'How do Organisms Reproduce?', 'Heredity', 'Light – Reflection and Refraction', 'The Human Eye and the Colourful World', 'Electricity', 'Magnetic Effects of Electric Current', 'Our Environment']),
    Mathematics: ch(['Real Numbers', 'Polynomials', 'Pair of Linear Equations in Two Variables', 'Quadratic Equations', 'Arithmetic Progressions', 'Triangles', 'Coordinate Geometry', 'Introduction to Trigonometry', 'Some Applications of Trigonometry', 'Circles', 'Areas Related to Circles', 'Surface Areas and Volumes', 'Statistics', 'Probability']),
    'Social Science': [
      ...ch(['The Rise of Nationalism in Europe', 'Nationalism in India', 'The Making of a Global World', 'The Age of Industrialisation', 'Print Culture and the Modern World'], 'History'),
      ...ch(['Resources and Development', 'Forest and Wildlife Resources', 'Water Resources', 'Agriculture', 'Minerals and Energy Resources', 'Manufacturing Industries', 'Lifelines of National Economy'], 'Geography'),
      ...ch(['Power Sharing', 'Federalism', 'Gender, Religion and Caste', 'Political Parties', 'Outcomes of Democracy'], 'Political Science'),
      ...ch(['Development', 'Sectors of the Indian Economy', 'Money and Credit', 'Globalisation and the Indian Economy', 'Consumer Rights'], 'Economics'),
    ],
    English: ch(['Reading comprehension', 'Writing skills', 'Grammar', 'First Flight (prose and poems)', 'Footprints without Feet']),
    Hindi: ch(['अपठित गद्यांश', 'व्याकरण', 'रचना', 'क्षितिज भाग 2', 'कृतिका भाग 2']),
  },
  9: {
    Science: ch(['Matter in Our Surroundings', 'Is Matter Around Us Pure?', 'Atoms and Molecules', 'Structure of the Atom', 'The Fundamental Unit of Life', 'Tissues', 'Motion', 'Force and Laws of Motion', 'Gravitation', 'Work and Energy', 'Sound', 'Improvement in Food Resources']),
    Mathematics: ch(['Number Systems', 'Polynomials', 'Coordinate Geometry', 'Linear Equations in Two Variables', "Introduction to Euclid's Geometry", 'Lines and Angles', 'Triangles', 'Quadrilaterals', 'Circles', "Heron's Formula", 'Surface Areas and Volumes', 'Statistics']),
    'Social Science': [
      ...ch(['The French Revolution', 'Socialism in Europe and the Russian Revolution', 'Nazism and the Rise of Hitler', 'Forest Society and Colonialism', 'Pastoralists in the Modern World'], 'History'),
      ...ch(['India – Size and Location', 'Physical Features of India', 'Drainage', 'Climate', 'Natural Vegetation and Wildlife', 'Population'], 'Geography'),
      ...ch(['What is Democracy? Why Democracy?', 'Constitutional Design', 'Electoral Politics', 'Working of Institutions', 'Democratic Rights'], 'Political Science'),
      ...ch(['The Story of Village Palampur', 'People as Resource', 'Poverty as a Challenge', 'Food Security in India'], 'Economics'),
    ],
    English: ch(['Reading comprehension', 'Writing skills', 'Grammar', 'Beehive (prose and poems)', 'Moments']),
    Hindi: ch(['अपठित गद्यांश', 'व्याकरण', 'रचना', 'क्षितिज भाग 1', 'कृतिका भाग 1']),
  },
};

export function chapters(cls, subject) {
  return CATALOG[cls]?.[subject] || [];
}

export function chapterLabel(c) {
  if (!c) return '';
  return c.book ? `${c.book} ${c.no} · ${c.name}` : `${c.no} ${c.name}`;
}

/** Match loose chapter references from the extractor ({no, name, book} or "Electricity") to catalog entries. */
export function matchChapters(cls, subject, refs = []) {
  const list = chapters(cls, subject);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').trim();
  const found = [];
  for (const ref of refs) {
    const r = typeof ref === 'object' && ref ? ref : { name: ref };
    let hit = null;
    const name = norm(r.name);
    if (name) hit = list.find((c) => norm(c.name) === name) || list.find((c) => norm(c.name).includes(name) || name.includes(norm(c.name)));
    if (!hit && r.no) hit = list.find((c) => c.no === Number(r.no) && (!r.book || norm(c.book) === norm(r.book)));
    if (hit && !found.includes(hit)) found.push(hit);
  }
  return found;
}

/** Guess class/subject/chapter from NCERT file names such as jesc111.pdf (Class 10 Science, Ch 11). */
export function guessFromFilename(filename) {
  const m = String(filename).toLowerCase().match(/^([ij])(esc|emh|ess|eff|efp|ebe|emo|hks|hkr)(\d)(\d\d)?/);
  if (!m) return {};
  const cls = m[1] === 'j' ? 10 : 9;
  const code = m[2];
  const part = Number(m[3]);
  const no = m[4] ? Number(m[4]) : null;
  const sstBooks = { 1: 'Geography', 2: 'Economics', 3: 'History', 4: 'Political Science' };
  const map = { esc: 'Science', emh: 'Mathematics', ess: 'Social Science', eff: 'English', efp: 'English', ebe: 'English', emo: 'English', hks: 'Hindi', hkr: 'Hindi' };
  const subject = map[code];
  let chapter = null;
  if (no && subject !== 'English' && subject !== 'Hindi') {
    const book = code === 'ess' ? sstBooks[part] : undefined;
    chapter = chapters(cls, subject).find((c) => c.no === no && (!book || c.book === book)) || null;
  }
  return { cls, subject, chapter, guessed: true };
}

/**
 * Printed page number of PDF page 1, minus 1 (NCERT chapter PDFs start at e.g. page 172).
 * Votes on standalone numbers in each page's first/last lines; 0 when there is no clear pattern.
 * Mirrored in the n8n PDF library workflow for uploads made through the n8n form.
 */
export function detectPageOffset(pages) {
  const votes = new Map();
  for (const p of pages) {
    const lines = String(p.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    for (const line of [...lines.slice(0, 2), ...lines.slice(-2)]) {
      const m = line.match(/^(\d{1,3})$/) || line.match(/^(\d{1,3})\s+[A-Za-zऀ-ॿ]/) || line.match(/[A-Za-zऀ-ॿ]\s+(\d{1,3})$/);
      if (!m) continue;
      const k = Number(m[1]) - p.page;
      if (k >= 0 && k < 700) votes.set(k, (votes.get(k) || 0) + 1);
    }
  }
  let best = 0;
  let bestVotes = 0;
  for (const [k, v] of votes) if (v > bestVotes) { best = k; bestVotes = v; }
  return bestVotes >= Math.max(2, Math.ceil(pages.length * 0.4)) ? best : 0;
}

export const DIFFICULTY_MIX = {
  easy: { easy: 60, medium: 30, hard: 10, label: 'Easy-heavy' },
  medium: { easy: 30, medium: 50, hard: 20, label: 'Balanced' },
  hard: { easy: 10, medium: 50, hard: 40, label: 'Challenging' },
};

export function subjectLabel(s) {
  return SUBJECT_LABEL[s] || s;
}
