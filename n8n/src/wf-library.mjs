// Workflow 4: textbook PDF library → RAG. Records live as JSON files in rag-library/, the vectors
// live in n8n's Simple Vector Store and are rebuilt from the files whenever n8n starts.
import {
  Workflow, T, CONFIG, CREDS, code, webhookParams, respondParams, codeParams, ifTrue, embedParams, memoryKey,
} from './helpers.mjs';
import { CATALOG } from '../../web/assets/core.js';

const META_FIELDS = ['doc_id', 'filename', 'title', 'class', 'subject', 'chapter_no', 'chapter_name', 'book', 'book_type', 'page'];

// Compact {class: {subject: [[no, name, book]]}} for filling chapter names from NCERT file names.
const COMPACT_CATALOG = JSON.stringify(Object.fromEntries(Object.entries(CATALOG).map(([cls, subjects]) => [
  cls, Object.fromEntries(Object.entries(subjects).map(([s, list]) => [s, list.map((c) => [c.no, c.name, c.book || null])])),
])));

const RECORD_HELPERS = `
const CATALOG = __CATALOG__;
const SUBJECTS = ['Science', 'Mathematics', 'Social Science', 'English', 'Hindi'];
function cleanText(t) {
  return String(t || '').replace(/\\u0000/g, '').replace(/[ \\t]+/g, ' ').replace(/ *\\n */g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 12000);
}
function slug(s) {
  return String(s || '').toLowerCase().replace(/\\.pdf$/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'doc';
}
function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function guessFromName(name) {
  const m = String(name || '').toLowerCase().match(/^([ij])(esc|emh|ess|eff|efp|ebe|emo|hks|hkr)(\\d)(\\d\\d)?/);
  if (!m) return {};
  const SUB = { esc: 'Science', emh: 'Mathematics', ess: 'Social Science', eff: 'English', efp: 'English', ebe: 'English', emo: 'English', hks: 'Hindi', hkr: 'Hindi' };
  const SST = { 1: 'Geography', 2: 'Economics', 3: 'History', 4: 'Political Science' };
  return { class: m[1] === 'j' ? 10 : 9, subject: SUB[m[2]], chapter_no: m[4] ? Number(m[4]) : null, book: m[2] === 'ess' ? SST[m[3]] : null };
}
function detectPageOffset(pages) {
  // Same vote as the website: printed page number of PDF page 1, minus 1.
  const votes = new Map();
  for (const p of pages) {
    const lines = String(p.text || '').split('\\n').map((l) => l.trim()).filter(Boolean);
    for (const line of lines.slice(0, 2).concat(lines.slice(-2))) {
      const m = line.match(/^(\\d{1,3})$/) || line.match(/^(\\d{1,3})\\s+[A-Za-z\\u0900-\\u097f]/) || line.match(/[A-Za-z\\u0900-\\u097f]\\s+(\\d{1,3})$/);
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
function chapterName(cls, subject, no, book) {
  const list = (CATALOG[String(cls)] || {})[subject] || [];
  const hit = list.find((c) => c[0] === Number(no) && (!book || !c[2] || c[2] === book));
  return hit ? hit[1] : null;
}
function makeRecord(d, pages, source) {
  const cls = Number(d.class) === 9 ? 9 : (Number(d.class) === 10 ? 10 : null);
  const subject = SUBJECTS.includes(d.subject) ? d.subject : null;
  const filename = String(d.filename || 'upload.pdf').slice(0, 120);
  const chapter_no = Number(d.chapter_no) || null;
  const book = d.book ? String(d.book).slice(0, 40) : null;
  const doc_id = slug(filename) + '-' + hash([filename, cls, subject, chapter_no, book || ''].join('|'));
  let error = null;
  if (!pages.length) error = 'No selectable text found in this PDF. Scanned PDFs need OCR before they can be searched.';
  else if (!cls || !subject) error = 'Class and subject are required.';
  return {
    doc_id, filename, title: String(d.title || filename.replace(/\\.pdf$/i, '')).slice(0, 120), class: cls, subject, chapter_no,
    chapter_name: String(d.chapter_name || '').slice(0, 100) || chapterName(cls, subject, chapter_no, book), book,
    book_type: d.book_type === 'other' ? 'other' : 'ncert', num_pages: Number(d.num_pages) || pages.length, pages,
    chars: pages.reduce((n, p) => n + p.text.length, 0), uploaded_at: new Date().toISOString(), source, error,
  };
}`;

const PAGE_ITEMS = `
function toPageItems(records, clearFirst) {
  const items = [];
  for (const r of records) {
    const chapter = [r.chapter_no ? 'Ch ' + r.chapter_no : '', r.chapter_name || ''].filter(Boolean).join(' ');
    for (const p of r.pages || []) {
      items.push({ json: {
        text: r.subject + ' · Class ' + r.class + (chapter ? ' · ' + chapter : '') + ' · page ' + p.page + '\\n' + p.text,
        doc_id: r.doc_id, filename: r.filename, title: r.title, class: r.class, subject: r.subject, chapter_no: r.chapter_no,
        chapter_name: r.chapter_name, book: r.book, book_type: r.book_type, page: p.page, clear_first: clearFirst,
      } });
    }
  }
  return items;
}`;

/* ---------------- Code node bodies ---------------- */

function buildRecordWebsite() {
  const b = $input.first().json.body || {};
  const d = b.doc || {};
  const pages = (Array.isArray(b.pages) ? b.pages : []).slice(0, 800)
    .map((p, i) => ({ page: Number(p.page) || i + 1, pdf_page: Number(p.pdf_page) || i + 1, text: cleanText(p.text) }))
    .filter((p) => p.text.length >= 30);
  return [{ json: makeRecord(d, pages, 'website') }];
}

function splitUploadedFiles() {
  const out = [];
  for (const item of $input.all()) {
    const form = { ...item.json };
    for (const [key, bin] of Object.entries(item.binary || {})) {
      const name = bin.fileName || `${key}.pdf`;
      if (!/pdf/i.test(bin.mimeType || '') && !/\.pdf$/i.test(name)) continue;
      out.push({ json: { form, fileName: name }, binary: { data: bin } });
    }
  }
  return out;
}

function buildRecordForm() {
  const split = $('Split uploaded files').all();
  const many = split.length > 1;
  return $input.all().map((item, i) => {
    const src = item.json.form ? item.json : ((split[i] || {}).json || {});
    const f = src.form || {};
    const texts = Array.isArray(item.json.text) ? item.json.text : [String(item.json.text || '')];
    const raw = texts.map((t, k) => ({ page: k + 1, text: String(t || '') }));
    const offset = detectPageOffset(raw);
    const pages = raw.map((p) => ({ page: p.page + offset, pdf_page: p.page, text: cleanText(p.text) })).filter((p) => p.text.length >= 30);
    const guess = guessFromName(src.fileName);
    const d = {
      filename: src.fileName,
      class: Number(f.Class) || guess.class,
      subject: f.Subject || guess.subject,
      chapter_no: guess.chapter_no || (many ? null : Number(f['Chapter number']) || null),
      chapter_name: many ? '' : String(f['Chapter name'] || ''),
      book: guess.book || null,
      book_type: /other/i.test(String(f.Book || '')) ? 'other' : 'ncert',
      num_pages: item.json.numpages,
    };
    return { json: makeRecord(d, pages, 'n8n form') };
  });
}

function uploadError() {
  const r = $input.first().json;
  return [{ json: { ok: false, error: r.error, doc_id: r.doc_id } }];
}

function planIndexing() {
  const records = $('Has text?').all();
  const existing = new Set($input.all().map((i) => i.json.status).filter((s) => s && s.doc_id && s.status !== 'deleted').map((s) => s.doc_id));
  const rebuild = records.some((r) => existing.has(r.json.doc_id));
  const now = new Date().toISOString();
  return records.map((r) => ({ json: { doc_id: r.json.doc_id, status: 'indexing', updated: now, pages: r.json.pages.length, rebuild } }));
}

function acceptedResponse() {
  const items = $('Plan indexing').all().map((i) => i.json);
  return [{ json: { ok: true, status: 'indexing', rebuild: items.some((i) => i.rebuild), docs: items.map((i) => ({ doc_id: i.doc_id, pages: i.pages, status: 'indexing' })) } }];
}

function uploadPageItems() {
  return toPageItems($('Has text?').all().map((i) => i.json), false);
}

function reindexAccepted() {
  return [{ json: { ok: true, status: 'reindexing' } }];
}

function deleteRequest() {
  const b = $input.first().json.body || {};
  const doc_id = String(b.doc_id || '').replace(/[^\w-]/g, '').slice(0, 80);
  if (!doc_id) return [{ json: { ok: false, error: 'doc_id is required.' } }];
  return [{ json: { doc_id, status: 'deleted', updated: new Date().toISOString() } }];
}

function deletedResponse() {
  return [{ json: { ok: true, deleted: $('Delete request').first().json.doc_id, status: 'reindexing' } }];
}

function rebuildPlan() {
  const records = $('Parse library (rebuild)').all().map((i) => i.json.record).filter((r) => r && r.doc_id);
  const deleted = new Set($input.all().map((i) => i.json.status).filter((s) => s && s.status === 'deleted').map((s) => s.doc_id));
  const live = records.filter((r) => !deleted.has(r.doc_id));
  const now = new Date().toISOString();
  if (!live.length) return [{ json: { doc_id: '__empty__', status: 'ready', updated: now } }];
  return live.map((r) => ({ json: { doc_id: r.doc_id, status: 'indexing', updated: now, pages: (r.pages || []).length } }));
}

function rebuildPageItems() {
  const records = $('Parse library (rebuild)').all().map((i) => i.json.record).filter((r) => r && r.doc_id);
  const deleted = new Set($('Parse statuses (rebuild)').all().map((i) => i.json.status).filter((s) => s && s.status === 'deleted').map((s) => s.doc_id));
  const items = toPageItems(records.filter((r) => !deleted.has(r.doc_id)), true);
  if (items.length) return items;
  // Empty library: insert one placeholder so the store is still cleared (retrieval skips "__empty__").
  return [{ json: { text: 'The Pariksha library is empty.', doc_id: '__empty__', filename: '', title: '', class: null, subject: '', chapter_no: null, chapter_name: '', book: null, book_type: 'ncert', page: 0, clear_first: true } }];
}

function markReady() {
  const counts = {};
  for (const it of $input.all()) {
    const id = it.json && it.json.metadata && it.json.metadata.doc_id;
    if (id) counts[id] = (counts[id] || 0) + 1;
  }
  const now = new Date().toISOString();
  return Object.keys(counts).filter((id) => id !== '__empty__').map((doc_id) => ({ json: { doc_id, status: 'ready', chunks: counts[doc_id], indexed_at: now, updated: now } }));
}

function markFailed() {
  const now = new Date().toISOString();
  const ids = new Set();
  for (const it of $input.all()) if (it.json && it.json.doc_id) ids.add(it.json.doc_id);
  if (!ids.size) {
    for (const n of ['Upload → page items', 'Rebuild → page items']) {
      if ($(n).isExecuted) $(n).all().forEach((i) => i.json.doc_id && ids.add(i.json.doc_id));
    }
  }
  const e = $input.first().json.error;
  const error = String((e && (e.message || e)) || 'Embedding failed').slice(0, 300);
  return [...ids].filter((id) => id !== '__empty__').map((doc_id) => ({ json: { doc_id, status: 'failed', error, updated: now } }));
}

function listDocuments() {
  const records = $('Parse records (list)').all().map((i) => i.json.record).filter((r) => r && r.doc_id);
  const statuses = {};
  for (const i of $input.all()) {
    const s = i.json.status;
    if (s && s.doc_id) statuses[s.doc_id] = s;
  }
  const docs = records.filter((r) => (statuses[r.doc_id] || {}).status !== 'deleted').map((r) => {
    const s = statuses[r.doc_id] || {};
    return {
      doc_id: r.doc_id, filename: r.filename, title: r.title, class: r.class, subject: r.subject, chapter_no: r.chapter_no,
      chapter_name: r.chapter_name, book: r.book, book_type: r.book_type, pages: (r.pages || []).length, num_pages: r.num_pages,
      chars: r.chars, uploaded_at: r.uploaded_at, source: r.source, status: s.status || 'indexing', chunks: s.chunks ?? null,
      indexed_at: s.indexed_at || null, error: s.error || null,
    };
  }).sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)));
  let base = '';
  try { base = String($env.WEBHOOK_URL || '').replace(/\/+$/, ''); } catch (e) { base = ''; }
  return [{
    json: {
      ok: true,
      docs,
      totals: {
        docs: docs.length,
        ready: docs.filter((d) => d.status === 'ready').length,
        pages: docs.reduce((n, d) => n + d.pages, 0),
        chunks: docs.reduce((n, d) => n + (d.chunks || 0), 0),
      },
      memory_key: '__MEMORY_KEY__',
      form_url: base ? `${base}/form/pariksha-upload` : null,
    },
  }];
}

/* ---------------- workflow ---------------- */

export function buildLibrary() {
  const wf = new Workflow('PrkPdfLibrary001', 'Pariksha · PDF library → RAG',
    'Upload textbook PDFs (website or n8n form) → pages → chunks → Gemini embeddings → Simple Vector Store, rebuilt from disk on start.');
  // Resolved at runtime from the PARIKSHA_LIB_DIR env var (forward slashes; set by start-pariksha.ps1).
  const LIB = CONFIG.LIB_DIR_EXPR;
  const toJsonFile = (y, x, name) => wf.add(name, T.convert, 1.1, [x, y], { operation: 'toJson', mode: 'each', binaryPropertyName: 'data', options: { fileName: '={{ $json.doc_id }}.json' } });
  const writeFile = (y, x, name, dir) => wf.add(name, T.file, 1, [x, y], { operation: 'write', fileName: `=${LIB}/${dir}/{{ $binary.data.fileName }}`, dataPropertyName: 'data', options: {} });
  const readFiles = (y, x, name, dir, once) => wf.add(name, T.file, 1, [x, y], { operation: 'read', fileSelector: `=${LIB}/${dir}/*.json`, options: {} }, { alwaysOutputData: true, ...(once ? { executeOnce: true } : {}) });
  const parseFiles = (y, x, name, key) => wf.add(name, T.extract, 1.1, [x, y], { operation: 'fromJson', binaryPropertyName: 'data', destinationKey: key, options: {} }, { onError: 'continueRegularOutput', alwaysOutputData: true });
  const helpers = (fnBody) => `${RECORD_HELPERS.replace('__CATALOG__', COMPACT_CATALOG)}\n${fnBody}`;

  wf.note('Note · storage', [-560, -360], `## Where the library lives\nFolder: env var \`PARIKSHA_LIB_DIR\` (start-pariksha.ps1 sets it to \`pariksha/rag-library\`)\nRecords: \`docs/*.json\` (page text)\nStatus: \`status/*.json\`\nVectors: Simple Vector Store \`${CONFIG.MEMORY_KEY}\` (in memory, rebuilt by **On n8n start**)\nEmbeddings: Gemini \`${CONFIG.EMBED_MODEL}\`, 1200-char chunks, 15 pages per batch`, { width: 720, height: 200, color: 5 });

  // ---- upload (website: text already extracted in the browser)
  wf.add('Upload webhook', T.webhook, 2.1, [-560, 0], webhookParams('pariksha/upload'));
  wf.add('Build record (website)', T.code, 2, [-320, 0], codeParams(code(buildRecordWebsite, {}, helpers(''))));
  // ---- upload (native n8n form with real PDF files)
  wf.add('Upload form', T.form, 2.3, [-800, 220], {
    formTitle: 'Pariksha · add textbook PDFs',
    formDescription: 'Upload NCERT chapter PDFs (or your own notes). They become searchable for papers, doubts and practice.',
    formFields: {
      values: [
        { fieldLabel: 'PDF files', fieldType: 'file', multipleFiles: true, acceptFileTypes: '.pdf', requiredField: true },
        { fieldLabel: 'Class', fieldType: 'dropdown', fieldOptions: { values: [{ option: '10' }, { option: '9' }] }, requiredField: true },
        { fieldLabel: 'Subject', fieldType: 'dropdown', fieldOptions: { values: ['Science', 'Mathematics', 'Social Science', 'English', 'Hindi'].map((option) => ({ option })) }, requiredField: true },
        { fieldLabel: 'Chapter number', fieldType: 'number' },
        { fieldLabel: 'Chapter name', fieldType: 'text', placeholder: 'e.g. Electricity' },
        { fieldLabel: 'Book', fieldType: 'dropdown', fieldOptions: { values: [{ option: 'NCERT textbook' }, { option: 'Other (not NCERT)' }] } },
      ],
    },
    responseMode: 'onReceived',
    options: { path: 'pariksha-upload', appendAttribution: false, respondWithOptions: { values: { respondWith: 'text', formSubmittedText: 'Got it! Your PDFs are being indexed and will be searchable in about a minute.' } } },
  });
  wf.add('Split uploaded files', T.code, 2, [-560, 220], codeParams(code(splitUploadedFiles)));
  wf.add('Read PDF text', T.extract, 1.1, [-320, 220], { operation: 'pdf', binaryPropertyName: 'data', options: { joinPages: false } });
  wf.add('Build record (form)', T.code, 2, [-100, 220], codeParams(code(buildRecordForm, {}, helpers(''))));

  wf.add('Has text?', T.if, 2.2, [140, 100], ifTrue('!$json.error', 'has-text'));
  wf.add('Upload error', T.code, 2, [380, 300], codeParams(code(uploadError)));
  wf.add('From website? (error)', T.if, 2.2, [600, 300], ifTrue("$('Upload webhook').isExecuted", 'web-error'));
  wf.add('Respond · upload error', T.respond, 1.4, [820, 300], respondParams(422));

  toJsonFile(100, 380, 'Record → file');
  writeFile(100, 600, 'Save record', 'docs');
  readFiles(100, 820, 'Load statuses', 'status', true);
  parseFiles(100, 1040, 'Parse statuses', 'status');
  wf.add('Plan indexing', T.code, 2, [1260, 100], codeParams(code(planIndexing)));
  toJsonFile(100, 1480, 'Status → file');
  writeFile(100, 1700, 'Save status', 'status');
  wf.add('Accepted response', T.code, 2, [1920, 100], codeParams(code(acceptedResponse)));
  wf.add('From website?', T.if, 2.2, [2140, 100], ifTrue("$('Upload webhook').isExecuted", 'web-upload'));
  wf.add('Respond · accepted', T.respond, 1.4, [2360, 0], respondParams(202));
  wf.add('Rebuild needed?', T.if, 2.2, [2580, 100], ifTrue("$('Plan indexing').first().json.rebuild === true", 'rebuild'));
  wf.add('Upload → page items', T.code, 2, [2820, 100], codeParams(code(uploadPageItems, {}, PAGE_ITEMS)));

  // ---- rebuild (n8n start, reindex button, after delete or re-upload)
  wf.add('On n8n start', T.n8nTrigger, 1, [-800, 640], { events: ['init'] });
  wf.add('Reindex webhook', T.webhook, 2.1, [-800, 820], webhookParams('pariksha/reindex'));
  wf.add('Reindex accepted', T.code, 2, [-560, 820], codeParams(code(reindexAccepted)));
  wf.add('Respond · reindexing', T.respond, 1.4, [-320, 820], respondParams(202));
  wf.add('Delete webhook', T.webhook, 2.1, [-800, 1000], webhookParams('pariksha/library/delete'));
  wf.add('Delete request', T.code, 2, [-560, 1000], codeParams(code(deleteRequest)));
  wf.add('Delete valid?', T.if, 2.2, [-320, 1000], ifTrue('!$json.error', 'delete-valid'));
  wf.add('Respond · delete error', T.respond, 1.4, [-100, 1180], respondParams(400));
  toJsonFile(1000, -100, 'Tombstone → file');
  writeFile(1000, 120, 'Save tombstone', 'status');
  wf.add('Deleted response', T.code, 2, [340, 1000], codeParams(code(deletedResponse)));
  wf.add('Respond · deleted', T.respond, 1.4, [560, 1000], respondParams());

  readFiles(640, 800, 'Load library (rebuild)', 'docs', true);
  parseFiles(640, 1020, 'Parse library (rebuild)', 'record');
  readFiles(640, 1240, 'Load statuses (rebuild)', 'status', true);
  parseFiles(640, 1460, 'Parse statuses (rebuild)', 'status');
  wf.add('Rebuild plan', T.code, 2, [1680, 640], codeParams(code(rebuildPlan)));
  toJsonFile(640, 1900, 'Status → file (rebuild)');
  writeFile(640, 2120, 'Save status (rebuild)', 'status');
  wf.add('Rebuild → page items', T.code, 2, [2340, 640], codeParams(code(rebuildPageItems, {}, PAGE_ITEMS)));

  // ---- embed in batches
  wf.add('Batch pages', T.loop, 3, [3080, 360], { batchSize: 15, options: {} });
  wf.add('Embed & store', T.vectorMem, 1.3, [3340, 460], {
    mode: 'insert',
    memoryKey: memoryKey(),
    embeddingBatchSize: 100,
    clearStore: '={{ $json.clear_first === true && $runIndex === 0 }}',
  }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueErrorOutput' });
  wf.add('Page loader', T.loader, 1.1, [3260, 700], {
    dataType: 'json',
    jsonMode: 'expressionData',
    jsonData: '={{ $json.text }}',
    textSplittingMode: 'custom',
    options: { metadata: { metadataValues: META_FIELDS.map((f) => ({ name: f, value: `={{ $json.${f} }}` })) } },
  });
  wf.add('Page splitter', T.splitter, 1, [3260, 900], { chunkSize: 1200, chunkOverlap: 150, options: {} });
  wf.add('Gemini embeddings', T.embedGemini, 1, [3460, 700], embedParams(), { credentials: CREDS.gemini });
  wf.add('Pause', T.wait, 1.1, [3580, 460], { resume: 'timeInterval', amount: 2, unit: 'seconds' });
  wf.add('Mark ready', T.code, 2, [3340, 200], codeParams(code(markReady)));
  toJsonFile(200, 3560, 'Ready status → file');
  writeFile(200, 3780, 'Save ready status', 'status');
  wf.add('Mark failed', T.code, 2, [3580, 660], codeParams(code(markFailed)));
  toJsonFile(660, 3800, 'Failed status → file');
  writeFile(660, 4020, 'Save failed status', 'status');

  // ---- list
  wf.add('Library webhook', T.webhook, 2.1, [-800, 1400], webhookParams('pariksha/library', 'GET'));
  readFiles(1400, -560, 'Load records (list)', 'docs', false);
  parseFiles(1400, -320, 'Parse records (list)', 'record');
  readFiles(1400, -100, 'Load statuses (list)', 'status', true);
  parseFiles(1400, 120, 'Parse statuses (list)', 'status');
  wf.add('List documents', T.code, 2, [340, 1400], codeParams(code(listDocuments)));
  wf.add('Respond · library', T.respond, 1.4, [560, 1400], respondParams());

  // wiring: uploads
  wf.chain('Upload webhook', 'Build record (website)', 'Has text?');
  wf.chain('Upload form', 'Split uploaded files', 'Read PDF text', 'Build record (form)', 'Has text?');
  wf.link('Has text?', 'Record → file', { out: 0 });
  wf.link('Has text?', 'Upload error', { out: 1 });
  wf.chain('Upload error', 'From website? (error)');
  wf.link('From website? (error)', 'Respond · upload error', { out: 0 });
  wf.chain('Record → file', 'Save record', 'Load statuses', 'Parse statuses', 'Plan indexing', 'Status → file', 'Save status', 'Accepted response', 'From website?');
  wf.link('From website?', 'Respond · accepted', { out: 0 });
  wf.link('From website?', 'Rebuild needed?', { out: 1 });
  wf.link('Respond · accepted', 'Rebuild needed?');
  wf.link('Rebuild needed?', 'Load library (rebuild)', { out: 0 });
  wf.link('Rebuild needed?', 'Upload → page items', { out: 1 });
  wf.link('Upload → page items', 'Batch pages');

  // wiring: rebuild triggers
  wf.link('On n8n start', 'Load library (rebuild)');
  wf.chain('Reindex webhook', 'Reindex accepted', 'Respond · reindexing', 'Load library (rebuild)');
  wf.chain('Delete webhook', 'Delete request', 'Delete valid?');
  wf.link('Delete valid?', 'Tombstone → file', { out: 0 });
  wf.link('Delete valid?', 'Respond · delete error', { out: 1 });
  wf.chain('Tombstone → file', 'Save tombstone', 'Deleted response', 'Respond · deleted', 'Load library (rebuild)');
  wf.chain('Load library (rebuild)', 'Parse library (rebuild)', 'Load statuses (rebuild)', 'Parse statuses (rebuild)', 'Rebuild plan', 'Status → file (rebuild)', 'Save status (rebuild)', 'Rebuild → page items', 'Batch pages');

  // wiring: batches
  wf.link('Batch pages', 'Mark ready', { out: 0 });
  wf.link('Batch pages', 'Embed & store', { out: 1 });
  wf.link('Embed & store', 'Pause', { out: 0 });
  wf.link('Embed & store', 'Mark failed', { out: 1 });
  wf.link('Pause', 'Batch pages');
  wf.link('Page loader', 'Embed & store', { type: 'ai_document' });
  wf.link('Page splitter', 'Page loader', { type: 'ai_textSplitter' });
  wf.link('Gemini embeddings', 'Embed & store', { type: 'ai_embedding' });
  wf.chain('Mark ready', 'Ready status → file', 'Save ready status');
  wf.chain('Mark failed', 'Failed status → file', 'Save failed status');

  // wiring: list
  wf.chain('Library webhook', 'Load records (list)', 'Parse records (list)', 'Load statuses (list)', 'Parse statuses (list)', 'List documents', 'Respond · library');
  return wf;
}
