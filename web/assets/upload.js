import {
  $, h, icon, api, toast, setBusy, initStatus, chapters, chapterLabel, guessFromFilename, detectPageOffset, subjectLabel, fmtDate, SUBJECTS,
} from './core.js';

const MAX_BODY = 4_000_000; // stay under the 4.5 MB Vercel Function body limit
const files = [];
let pollTimer = null;
let pdfjs = null;

async function loadPdfJs() {
  if (!pdfjs) {
    pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
}

// Same line reconstruction as n8n's "Extract From File → PDF", so both upload paths read pages alike.
function parseText(content) {
  let lastY;
  const text = [];
  for (const item of content.items) {
    if (!('str' in item)) continue;
    if (lastY === item.transform[5] || lastY === undefined) text.push(item.str);
    else text.push(`\n${item.str}`);
    lastY = item.transform[5];
  }
  return text.join('');
}

async function readPdf(entry) {
  const lib = await loadPdfJs();
  const doc = await lib.getDocument({ data: new Uint8Array(await entry.file.arrayBuffer()), isEvalSupported: false }).promise;
  entry.numPages = doc.numPages;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    pages.push({ page: i, text: parseText(await page.getTextContent()) });
    page.cleanup();
    if (i % 5 === 0 || i === doc.numPages) { entry.progress = `Reading page ${i} of ${doc.numPages}…`; renderFiles(); }
  }
  await doc.destroy();
  entry.pages = pages;
  entry.chars = pages.reduce((n, p) => n + p.text.trim().length, 0);
  entry.firstPage = 1 + detectPageOffset(pages);
  entry.status = entry.chars < 200 ? 'empty' : 'ready';
  entry.progress = '';
}

function addFiles(list) {
  for (const file of list) {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast(`${file.name} is not a PDF.`); continue; }
    const g = guessFromFilename(file.name);
    const entry = {
      id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 6)}`,
      file, status: 'reading', progress: 'Reading…', pages: [], numPages: 0, chars: 0, firstPage: 1,
      meta: { cls: g.cls || 10, subject: g.subject || 'Science', chapterId: g.chapter?.id || '', bookType: 'ncert', title: '' },
      guessed: Boolean(g.subject),
    };
    files.push(entry);
    readPdf(entry).catch((err) => { entry.status = 'error'; entry.progress = `Could not read this PDF: ${err.message}`; }).finally(renderFiles);
  }
  renderFiles();
}

function select(id, value, options, onchange) {
  const el = h('select', { class: 'select', id }, options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
  el.addEventListener('change', (e) => onchange(e.target.value));
  return el;
}

function fileCard(entry) {
  const m = entry.meta;
  const list = chapters(m.cls, m.subject);
  const field = (label, control) => h('div', { class: 'field' }, h('label', { class: 'label', for: control.id }, label), control);
  const status = {
    reading: h('span', { class: 'tag accent' }, entry.progress || 'READING…'),
    ready: h('span', { class: 'tag easy' }, `${entry.numPages} PAGES · ${Math.round(entry.chars / 1000)}K CHARACTERS`),
    empty: h('span', { class: 'tag orange' }, 'NO TEXT — SCANNED PDF?'),
    error: h('span', { class: 'tag orange' }, 'UNREADABLE'),
    uploading: h('span', { class: 'tag accent' }, 'SENDING TO N8N…'),
    done: h('span', { class: 'tag easy' }, 'ADDED ✓'),
  }[entry.status];
  const remove = h('button', { type: 'button', class: 'btn btn-sm', 'aria-label': `Remove ${entry.file.name}` }, icon('x', { size: 14 }));
  remove.addEventListener('click', () => { files.splice(files.indexOf(entry), 1); renderFiles(); });
  const firstPage = h('input', { class: 'input', id: `${entry.id}-fp`, type: 'number', min: 1, max: 999, value: entry.firstPage });
  firstPage.addEventListener('change', (e) => { entry.firstPage = Math.max(1, Number(e.target.value) || 1); });
  const editable = entry.status === 'ready';
  return h('div', { class: 'file-card' },
    h('div', { class: 'row-between' },
      h('div', { class: 'row', style: { gap: '10px', minWidth: '0' } }, icon('file', { size: 20, stroke: 2.5 }), h('strong', { style: { overflowWrap: 'anywhere' } }, entry.file.name)),
      h('div', { class: 'row' }, status, entry.status !== 'uploading' ? remove : null)),
    entry.status === 'empty' ? h('p', { class: 'small' }, 'This PDF has no selectable text (probably scanned images), so it cannot be searched. Use the text PDFs from ncert.nic.in.') : null,
    entry.status === 'error' ? h('p', { class: 'small' }, entry.progress) : null,
    editable ? h('div', { class: 'grid' },
      field('CLASS', select(`${entry.id}-cls`, m.cls, [[10, 'Class 10'], [9, 'Class 9']], (v) => { m.cls = Number(v); m.chapterId = ''; renderFiles(); })),
      field('SUBJECT', select(`${entry.id}-sub`, m.subject, SUBJECTS.map((s) => [s, subjectLabel(s)]), (v) => { m.subject = v; m.chapterId = ''; renderFiles(); })),
      field('CHAPTER', select(`${entry.id}-ch`, m.chapterId, [['', 'Whole book / other'], ...list.map((c) => [c.id, chapterLabel(c)])], (v) => { m.chapterId = v; })),
      field('BOOK', select(`${entry.id}-bt`, m.bookType, [['ncert', 'NCERT textbook'], ['other', 'Other — not NCERT']], (v) => { m.bookType = v; })),
      field('BOOK PAGE OF PDF PAGE 1', firstPage)) : null,
    editable && entry.guessed ? h('p', { class: 'small muted' }, 'Class, subject and chapter were guessed from the NCERT file name — check them.') : null);
}

function renderFiles() {
  $('#files').replaceChildren(...files.map(fileCard));
  const ready = files.filter((f) => f.status === 'ready');
  const btn = $('#upload-btn');
  btn.hidden = !files.length;
  btn.disabled = !ready.length || files.some((f) => f.status === 'reading' || f.status === 'uploading');
  btn.textContent = ready.length ? `Add ${ready.length} PDF${ready.length === 1 ? '' : 's'} to library` : 'Add to library';
}

async function uploadAll() {
  const ready = files.filter((f) => f.status === 'ready');
  const btn = $('#upload-btn');
  setBusy(btn, true, 'Uploading…');
  let added = 0;
  for (const entry of ready) {
    const m = entry.meta;
    const c = chapters(m.cls, m.subject).find((x) => x.id === m.chapterId);
    const offset = entry.firstPage - 1;
    const body = {
      doc: {
        filename: entry.file.name, title: entry.file.name.replace(/\.pdf$/i, ''), class: m.cls, subject: m.subject,
        chapter_no: c ? c.no : null, chapter_name: c ? c.name : null, book: c?.book || null, book_type: m.bookType, num_pages: entry.numPages,
      },
      pages: entry.pages.map((p) => ({ page: p.page + offset, pdf_page: p.page, text: p.text })),
    };
    const size = JSON.stringify(body).length;
    if (size > MAX_BODY) {
      entry.status = 'error';
      entry.progress = `This PDF has too much text for one upload (${Math.round(size / 1e6)} MB). Upload it chapter by chapter.`;
      renderFiles();
      continue;
    }
    entry.status = 'uploading';
    renderFiles();
    try {
      await api('upload', body, { timeout: 60000 });
      entry.status = 'done';
      added++;
    } catch (err) {
      entry.status = 'error';
      entry.progress = err.message;
    }
    renderFiles();
  }
  setBusy(btn, false);
  renderFiles();
  if (added) {
    toast(`${added} PDF${added === 1 ? '' : 's'} sent to n8n. Indexing takes a few seconds per chapter.`, 'ok');
    setTimeout(() => { for (const f of files.filter((x) => x.status === 'done')) files.splice(files.indexOf(f), 1); renderFiles(); }, 2500);
  }
  loadLibrary();
}

/* ---------------- library table ---------------- */

async function loadLibrary() {
  clearTimeout(pollTimer);
  let res;
  try {
    res = await api('library', undefined, { timeout: 30000 });
  } catch (err) {
    $('#library-rows').replaceChildren(h('p', { class: 'empty' }, `Could not load the library: ${err.message}`));
    return;
  }
  const docs = res.docs || [];
  const t = res.totals || {};
  $('#totals').textContent = docs.length ? `${t.docs} PDFS · ${t.pages} PAGES · ${t.chunks} PASSAGES` : '';
  if (res.form_url) {
    $('#form-card').hidden = false;
    $('#form-link').href = res.form_url;
  }
  if (!docs.length) {
    $('#library-rows').replaceChildren(h('p', { class: 'empty' }, 'No PDFs yet. Add a chapter on the left — for example Class 10 Science Chapter 11 (jesc111.pdf) from ncert.nic.in.'));
    return;
  }
  $('#library-rows').replaceChildren(...docs.map((d) => {
    const statusTag = d.status === 'ready'
      ? h('span', { class: 'tag easy', title: d.indexed_at ? `Indexed ${fmtDate(d.indexed_at)}` : '' }, `READY · ${d.chunks ?? 0}`)
      : d.status === 'failed'
        ? h('span', { class: 'tag orange', title: d.error || '' }, 'FAILED')
        : h('span', { class: 'tag accent' }, 'INDEXING…');
    const del = h('button', { type: 'button', class: 'btn btn-sm', 'aria-label': `Delete ${d.title}` }, icon('trash', { size: 14 }));
    del.addEventListener('click', () => removeDoc(d, del));
    const chapter = d.chapter_no ? `Ch ${d.chapter_no}${d.chapter_name ? ` ${d.chapter_name}` : ''}` : 'Whole book';
    return h('div', { class: 't-row' },
      h('span', {}, h('strong', { style: { overflowWrap: 'anywhere' } }, d.title), h('span', { class: 't-sub' }, `${chapter}${d.book_type === 'other' ? ' · NOT NCERT' : ''} · ${d.source === 'n8n form' ? 'N8N FORM' : 'WEBSITE'}`.toUpperCase())),
      h('span', {}, `Class ${d.class} · ${subjectLabel(d.subject)}`),
      h('span', { class: 'mono' }, d.pages),
      h('span', {}, statusTag),
      h('span', { style: { justifySelf: 'end' } }, del));
  }));
  if (docs.some((d) => d.status === 'indexing')) pollTimer = setTimeout(loadLibrary, 3000);
}

async function removeDoc(d, btn) {
  if (!window.confirm(`Remove “${d.title}” from the library? The vector store is rebuilt without it.`)) return;
  setBusy(btn, true, '');
  try {
    await api('library-delete', { doc_id: d.doc_id }, { timeout: 30000 });
    toast(`Removed ${d.title}. Rebuilding the index…`, 'ok');
  } catch (err) {
    toast(err.message, 'bad');
  }
  setTimeout(loadLibrary, 800);
}

async function reindex(btn) {
  setBusy(btn, true, 'Starting…');
  try {
    await api('reindex', {}, { timeout: 30000 });
    toast('Re-indexing every PDF in the library.', 'ok');
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    setBusy(btn, false);
  }
  setTimeout(loadLibrary, 800);
}

function init() {
  initStatus();
  const drop = $('#drop');
  const input = $('#file-input');
  input.addEventListener('change', () => { addFiles([...input.files]); input.value = ''; });
  for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-drag'); });
  for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-drag'); });
  drop.addEventListener('drop', (e) => addFiles([...(e.dataTransfer?.files || [])]));
  $('#upload-btn').addEventListener('click', uploadAll);
  $('#refresh-btn').addEventListener('click', loadLibrary);
  $('#reindex-btn').addEventListener('click', (e) => reindex(e.currentTarget));
  loadLibrary();
}

init();
