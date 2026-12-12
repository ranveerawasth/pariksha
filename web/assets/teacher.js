import {
  $, $$, h, icon, api, toast, setBusy, store, sessionId, params, initStatus, downloadBase64, printHtml,
  chapters, chapterLabel, matchChapters, DIFFICULTY_MIX, subjectLabel,
} from './core.js';
import { paperToHtml } from './paper-html.js';

const state = {
  cls: 10,
  subject: 'Science',
  selected: new Set(),
  mix: 'medium',
  library: [],
  paper: null,
  settings: null,
  stats: null,
  files: null,
  stale: false,
  savedId: null,
  showAnswers: false,
  expanded: new Set(),
};

const INTENT_LABEL = {
  paper_request: 'Paper request',
  practice_quiz: 'Practice quiz',
  doubt: 'Doubt',
  greeting_help: 'Greeting / help',
  out_of_scope: 'Not about studies',
  unclear: 'Unclear',
};

/* ---------------- form ---------------- */

function setPressed(group, value) {
  for (const b of $$('button', group)) b.setAttribute('aria-pressed', String(b.dataset.value === String(value)));
}

function libraryDocsFor(chapter) {
  return state.library.filter((d) => Number(d.class) === state.cls && d.subject === state.subject && d.status !== 'failed'
    && (Number(d.chapter_no) === chapter.no && (!chapter.book || !d.book || d.book === chapter.book)));
}

function renderChapters() {
  const list = chapters(state.cls, state.subject);
  const box = $('#chapters');
  box.replaceChildren(...list.map((c) => {
    const inLib = libraryDocsFor(c).length > 0;
    const chip = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(state.selected.has(c.id)), title: inLib ? 'PDF in your library' : undefined },
      inLib ? h('span', { class: 'has-pdf', 'aria-hidden': 'true' }) : null, chapterLabel(c), inLib ? h('span', { class: 'sr-only' }, ' (PDF in library)') : null);
    chip.addEventListener('click', () => {
      if (state.selected.has(c.id)) state.selected.delete(c.id); else state.selected.add(c.id);
      chip.setAttribute('aria-pressed', String(state.selected.has(c.id)));
      updateChapterLegend();
    });
    return chip;
  }));
  updateChapterLegend();
  updateLibraryNote();
}

function updateChapterLegend() {
  $('#chapters-legend').textContent = `CHAPTERS · ${state.selected.size} SELECTED`;
}

function updateLibraryNote() {
  const note = $('#library-note');
  const docs = state.library.filter((d) => Number(d.class) === state.cls && d.subject === state.subject && d.status !== 'failed');
  if (!state.library.length) {
    note.hidden = false;
    note.replaceChildren('Your PDF library is empty, so questions will come from general NCERT knowledge and be tagged “Not from your books”. ', h('a', { href: 'upload.html' }, 'Upload chapter PDFs →'));
  } else if (!docs.length) {
    note.hidden = false;
    note.replaceChildren(`No PDFs for Class ${state.cls} ${subjectLabel(state.subject)} in your library yet. `, h('a', { href: 'upload.html' }, 'Upload them →'));
  } else {
    note.hidden = true;
  }
}

function setMix(value) {
  state.mix = DIFFICULTY_MIX[value] ? value : 'medium';
  setPressed($('#mix-seg'), state.mix);
  const mix = DIFFICULTY_MIX[state.mix];
  const [e, m, hd] = $$('#mix-bar > div');
  e.style.flex = `${mix.easy} 1 0`; e.textContent = `Easy ${mix.easy}%`;
  m.style.flex = `${mix.medium} 1 0`; m.textContent = `Medium ${mix.medium}%`;
  hd.style.flex = `${mix.hard} 1 0`; hd.textContent = `Hard ${mix.hard}%`;
}

function setClass(cls) {
  state.cls = Number(cls) === 9 ? 9 : 10;
  setPressed($('#class-seg'), state.cls);
  state.selected.clear();
  renderChapters();
}

function setSubject(subject) {
  state.subject = subject;
  $('#subject').value = subject;
  state.selected.clear();
  renderChapters();
}

/* ---------------- understand (Laya → LLM fallback in n8n) ---------------- */

async function understand() {
  const message = $('#req').value.trim();
  if (!message) { toast('Describe the paper first, for example “40 marks class 9 maths polynomials”.'); $('#req').focus(); return null; }
  const btn = $('#understand-btn');
  setBusy(btn, true, 'Reading…');
  try {
    const res = await api('understand', { message, role: 'teacher', sessionId: sessionId() }, { timeout: 60000 });
    showUnderstood(res);
    return res;
  } catch (err) {
    toast(err.message, 'bad');
    return null;
  } finally {
    setBusy(btn, false);
  }
}

function showUnderstood(res) {
  const box = $('#understood');
  const chips = $('#understood-chips');
  const msg = $('#understood-msg');
  box.hidden = false;
  const c = res.classifier || {};
  const conf = c.by === 'laya' && typeof c.laya?.top === 'number' ? ` ${Math.round(c.laya.top * 100)}%` : '';
  $('#classifier-line').textContent = `INTENT · ${(INTENT_LABEL[res.intent] || res.intent || '').toUpperCase()} · ${c.by === 'llm' ? 'LLM FALLBACK' : String(c.by || '').toUpperCase()}${conf}`;
  $('#classifier-line').title = c.by === 'llm' && c.laya?.label ? `Laya guessed “${c.laya.label}” but was not sure enough, so the LLM classifier decided.` : 'Which classifier layer read your request';
  chips.replaceChildren();
  msg.hidden = true;

  if (res.intent !== 'paper_request' && res.intent !== 'practice_quiz') {
    box.className = 'notice orange';
    msg.hidden = false;
    msg.replaceChildren(res.message || 'That does not look like a paper request.');
    if (res.intent === 'doubt') msg.append(' ', h('a', { href: `student.html?q=${encodeURIComponent($('#req').value.trim())}` }, 'Ask it as a doubt →'));
    return;
  }
  box.className = 'notice green';
  const f = res.fields || {};
  if (f.class) setClass(f.class);
  if (f.subject && chapters(state.cls, f.subject).length) setSubject(f.subject);
  const matched = matchChapters(state.cls, state.subject, f.chapters || []);
  for (const m of matched) state.selected.add(m.id);
  renderChapters();
  if (f.marks) $('#marks').value = Math.max(10, Math.min(100, Number(f.marks)));
  if (f.time) {
    const opt = [...$('#time').options].find((o) => o.text.toLowerCase().startsWith(String(f.time).toLowerCase().replace(/hrs?\b/, 'hour')));
    if (opt) $('#time').value = opt.value;
  }
  if (f.difficulty) setMix(String(f.difficulty).toLowerCase());
  if (f.topics && !matched.length) $('#topics').value = f.topics;
  if (f.title) $('#title').value = f.title;

  const chip = (t) => h('span', { class: 'tag', style: { fontSize: '14px', fontFamily: 'var(--f-body)', fontWeight: '700', padding: '2px 10px' } }, t);
  chips.append(chip(`Class ${state.cls}`), chip(subjectLabel(state.subject)));
  for (const m of matched) chips.append(chip(m.book ? `${m.book} ${m.no} ${m.name}` : `Ch ${m.no} ${m.name}`));
  if (!matched.length && f.topics) chips.append(chip(f.topics));
  chips.append(chip(`${$('#marks').value} marks`), chip(`${DIFFICULTY_MIX[state.mix].label} mix`));
  if (res.intent === 'practice_quiz') {
    msg.hidden = false;
    msg.replaceChildren('This reads like a practice quiz. You can still make a paper, or ',
      h('a', { href: `practice.html?class=${state.cls}&subject=${encodeURIComponent(state.subject)}${matched[0] ? `&chapter=${matched[0].id}` : ''}` }, 'start a practice quiz →'));
  }
  if (res.missing?.length) {
    msg.hidden = false;
    msg.append(h('span', {}, ` Missing: ${res.missing.join(', ')} — pick it in the form.`));
  }
}

/* ---------------- generate ---------------- */

function readSettings() {
  const list = chapters(state.cls, state.subject);
  const chosen = list.filter((c) => state.selected.has(c.id));
  const marks = Math.max(10, Math.min(100, Math.round(Number($('#marks').value) || 80)));
  const settings = {
    board: 'CBSE',
    class: state.cls,
    subject: state.subject,
    chapters: chosen.map((c) => ({ no: c.no, name: c.name, book: c.book || null })),
    topics: $('#topics').value.trim(),
    marks,
    time: $('#time').value,
    difficulty: state.mix,
    mix: { easy: DIFFICULTY_MIX[state.mix].easy, medium: DIFFICULTY_MIX[state.mix].medium, hard: DIFFICULTY_MIX[state.mix].hard },
    options: {
      cbse_pattern: $('#opt-pattern').checked,
      case_based: $('#opt-case').checked,
      research_online: $('#opt-research').checked,
    },
    title: $('#title').value.trim(),
    request: $('#req').value.trim(),
    language: state.subject === 'Hindi' ? 'Hindi' : 'English',
    avoid: $('#opt-recent').checked ? recentQuestions() : [],
  };
  return settings;
}

function recentQuestions() {
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  const out = [];
  for (const p of store.get('papers', [])) {
    if (new Date(p.created).getTime() < cutoff) continue;
    if (Number(p.settings?.class) !== state.cls || p.settings?.subject !== state.subject) continue;
    for (const s of p.paper?.sections || []) for (const q of s.questions || []) out.push(String(q.text || '').slice(0, 140));
  }
  return out.slice(0, 60);
}

let timer = null;
function startProgress(settings) {
  $('#empty').hidden = true;
  const card = $('#progress');
  card.hidden = false;
  $('#downloads').hidden = true;
  $('#progress-bar').hidden = false;
  $('#progress-title').textContent = 'Writing your paper…';
  const started = Date.now();
  const tick = () => { $('#progress-time').textContent = `${Math.round((Date.now() - started) / 1000)} s`; };
  tick();
  clearInterval(timer);
  timer = setInterval(tick, 1000);
  const steps = [
    'Understood your request',
    'Search your textbook PDFs for these chapters',
    settings.options.research_online ? 'Check the latest board pattern online' : null,
    'Write the questions and the answer key',
    'Total the marks and repair the output if needed',
    'Build the PDFs',
  ].filter(Boolean);
  $('#progress-steps').replaceChildren(...steps.map((s, i) => h('li', { class: i === 0 ? '' : 'pending' }, i === 0 ? icon('check', { size: 18, stroke: 3.5 }) : h('span', { class: 'ico', 'aria-hidden': 'true' }, '…'), s)));
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function finishProgress(res) {
  clearInterval(timer);
  const s = res.stats || {};
  $('#progress-bar').hidden = true;
  $('#progress-title').textContent = 'Paper ready';
  if (s.ms) $('#progress-time').textContent = `${Math.round(s.ms / 1000)} s`;
  const lines = [
    'Understood your request',
    s.passages ? `Used ${s.passages} passages from ${s.docs?.length || 0} PDF${s.docs?.length === 1 ? '' : 's'} in your library` : 'No matching PDFs in your library — wrote from general NCERT knowledge',
    s.pattern_source ? `Board pattern: ${s.pattern_source}` : null,
    `Wrote ${s.questions ?? '?'} questions${s.from_book !== undefined ? ` (${s.from_book} from your books)` : ''} with ${s.model || 'the LLM'}`,
    s.mcq_checked ? `A second model checked ${s.mcq_checked} MCQs${s.mcq_fixed ? ` and fixed ${s.mcq_fixed}` : ' — all had one right answer'}` : null,
    s.repaired ? 'Output was repaired by the JSON fixer' : `Marks add up to ${s.marks_total ?? '?'} of ${s.marks_target ?? '?'}`,
    res.files ? 'Built the question paper and answer key PDFs' : 'PDF builder unavailable — use Print instead',
  ].filter(Boolean);
  $('#progress-steps').replaceChildren(...lines.map((l) => h('li', {}, icon('check', { size: 18, stroke: 3.5 }), l)));
  renderDownloads();
}

function renderDownloads() {
  $('#downloads').hidden = false;
  const label = (kind) => [icon('download', { size: 18 }), state.stale ? `Rebuild ${kind} PDF` : `${kind} (PDF)`];
  $('#dl-paper').replaceChildren(...label('Question paper'));
  $('#dl-key').replaceChildren(...label('Answer key'));
}

async function generate() {
  const settings = readSettings();
  if (!settings.chapters.length && !settings.topics) {
    if ($('#req').value.trim()) {
      const res = await understand();
      if (!res || (res.intent !== 'paper_request' && res.intent !== 'practice_quiz')) return;
      return generate();
    }
    toast('Pick at least one chapter or type the topics to cover.');
    return;
  }
  const btn = $('#generate-btn');
  setBusy(btn, true, 'Generating…');
  startProgress(settings);
  $('#paper-warning').hidden = true;
  try {
    const res = await api('paper', settings, { timeout: 295000 });
    state.paper = res.paper;
    state.settings = settings;
    state.stats = res.stats || {};
    state.files = res.files || null;
    state.stale = false;
    state.expanded.clear();
    finishProgress(res);
    renderPaper();
    saveCurrent(true);
    showWarnings(res.warnings || []);
  } catch (err) {
    clearInterval(timer);
    $('#progress-bar').hidden = true;
    $('#progress-title').textContent = 'Could not make the paper';
    $('#progress-steps').replaceChildren(h('li', {}, err.message));
    toast(err.message, 'bad');
  } finally {
    setBusy(btn, false);
  }
}

function showWarnings(warnings) {
  const box = $('#paper-warning');
  const s = state.stats || {};
  const all = [...warnings];
  if (s.marks_total && s.marks_target && s.marks_total !== s.marks_target) all.unshift(`Marks add up to ${s.marks_total}, not ${s.marks_target}. Regenerate a question or generate again.`);
  box.hidden = !all.length;
  box.replaceChildren(...all.map((w) => h('p', { style: { fontWeight: '500' } }, w)));
}

/* ---------------- preview ---------------- */

const DIFF_CLASS = { easy: 'easy', medium: 'medium', hard: 'hard' };

function sectionLetter(section, i) {
  const m = String(section.name || '').match(/section\s+([a-z])/i);
  return m ? m[1].toUpperCase() : String.fromCharCode(65 + i);
}

function sectionSummary(section) {
  const qs = section.questions || [];
  const marks = [...new Set(qs.map((q) => q.marks))];
  const type = qs[0]?.type === 'mcq' ? 'MCQ' : qs[0]?.type === 'case_study' ? 'case' : 'marks';
  return `${qs.length} × ${marks.length === 1 ? marks[0] : marks.join('/')} ${type}`;
}

function renderPaper() {
  const paper = state.paper;
  const el = $('#paper');
  if (!paper) { el.hidden = true; return; }
  el.hidden = false;
  const meta = paper.exam_meta || {};
  const sections = paper.sections || [];
  const chapterLine = (state.settings?.chapters || []).map((c) => (c.book ? `${c.book} ${c.no}` : c.no)).join(', ');

  const answersBtn = h('button', { type: 'button', class: 'btn btn-sm', 'aria-pressed': String(state.showAnswers) }, state.showAnswers ? 'Hide answers' : 'Show answers');
  answersBtn.addEventListener('click', () => { state.showAnswers = !state.showAnswers; renderPaper(); });

  const head = h('header', { class: 'paper-head' },
    h('div', { class: 'row-between', style: { alignItems: 'flex-end' } },
      h('div', {},
        h('div', { class: 'label' }, `CLASS ${meta.class || state.settings?.class || ''} · ${String(meta.subject || '').toUpperCase()}${chapterLine ? ` · CHAPTERS ${chapterLine}` : ''}`),
        h('h2', { class: 'paper-title' }, meta.title || `${meta.subject || 'Paper'}`)),
      h('div', { class: 'paper-marks' }, `MAX MARKS ${meta.total_marks ?? ''}`, h('br'), `TIME ${String(meta.time || '').toUpperCase()}`)),
    h('div', { class: 'section-strip' }, sections.map((s, i) => h('div', {}, h('strong', {}, sectionLetter(s, i)), h('br'), sectionSummary(s)))),
    h('div', { class: 'row' }, answersBtn));

  const body = h('div', { class: 'paper-body' });
  sections.forEach((section, si) => {
    body.append(h('h3', { class: 'section-title' }, h('span', { class: 'letter' }, sectionLetter(section, si)), section.title || section.name || ''));
    const qs = section.questions || [];
    const open = state.expanded.has(si);
    const visible = open ? qs : qs.slice(0, 3);
    visible.forEach((q) => body.append(questionCard(q, section)));
    if (qs.length > 3) {
      const more = h('button', { type: 'button', class: 'btn btn-dashed', style: { marginBottom: '8px' } }, open ? `Show fewer in ${section.name}` : `Show ${qs.length - 3} more in ${section.name}`);
      more.addEventListener('click', () => { if (open) state.expanded.delete(si); else state.expanded.add(si); renderPaper(); });
      body.append(more);
    }
  });
  el.replaceChildren(head, body);
}

function questionCard(q, section) {
  const letters = 'abcdefghij';
  const right = String(q.correct_option || '').trim().toLowerCase();
  const fresh = q._regenerated;
  const card = h('div', { class: `q-card${q.from_book === false ? ' ungrounded' : ''}${fresh ? ' fresh' : ''}` });
  if (fresh) card.append(h('span', { class: 'q-badge green' }, 'REGENERATED'));
  else if (q.from_book === false) card.append(h('span', { class: 'q-badge' }, 'NOT FROM YOUR BOOKS'));
  card.append(h('div', { class: 'q-main' }, h('strong', {}, `${q.no}.`), h('span', { class: 'q-text' }, q.text || ''), h('span', { class: 'q-marks' }, `[${q.marks}]`)));
  if (Array.isArray(q.options) && q.options.length) {
    card.append(h('div', { class: 'q-options' }, q.options.map((o, i) => h('span', { class: state.showAnswers && letters[i] === right ? 'is-right' : '' }, `(${letters[i]}) ${o}`))));
  }
  if (Array.isArray(q.sub_questions) && q.sub_questions.length) {
    card.append(h('div', { class: 'q-sub' }, q.sub_questions.map((s) => h('span', {}, h('strong', {}, `(${s.no}) `), s.text, s.marks ? ` [${s.marks}]` : ''))));
  }
  if (state.showAnswers) {
    const box = h('div', { class: 'answer-box' }, h('span', { class: 'label', style: { fontSize: '12px' } }, 'ANSWER · MARKING POINTS'));
    if (right) box.append(h('span', {}, h('strong', {}, `Answer: (${right})`)));
    if (q.solution) box.append(h('span', {}, q.solution));
    for (const p of q.marking_points || []) box.append(h('span', {}, `• ${p}`));
    for (const s of q.sub_questions || []) if (s.solution) box.append(h('span', {}, h('strong', {}, `(${s.no}) `), s.solution));
    card.append(box);
  }
  const tags = h('div', { class: 'q-tags' });
  const diff = String(q.difficulty || '').toLowerCase();
  if (DIFF_CLASS[diff]) tags.append(h('span', { class: `tag ${DIFF_CLASS[diff]}` }, diff.toUpperCase()));
  const where = [q.chapter, q.topic].filter(Boolean).join(' · ').toUpperCase();
  const page = q.source?.page ? ` · P. ${q.source.page}` : '';
  if (where || page) tags.append(h('span', { class: 'tag', style: q.from_book === false || fresh ? { background: 'var(--white)' } : null }, `${where}${page}`));
  if (q.from_book !== false && q.source?.page) tags.append(h('span', { class: 'tag' }, icon('check', { size: 12, stroke: 4 }), 'FROM YOUR BOOK'));
  if (q.type === 'mcq' && state.stats?.mcq_checked) {
    tags.append(h('span', { class: 'tag', title: q.checked_fix ? `The checker fixed this question: ${q.checked_fix}` : 'A second model confirmed exactly one option is right' },
      icon('check', { size: 12, stroke: 4 }), q.checked_fix ? 'CHECKED · FIXED' : 'CHECKED'));
  }
  const regen = h('button', { type: 'button', class: 'btn btn-sm' }, icon('refresh', { size: 16 }), 'Regenerate');
  regen.addEventListener('click', () => regenerate(q, section, regen));
  card.append(h('div', { class: 'q-foot' }, tags, regen));
  return card;
}

async function regenerate(q, section, btn) {
  setBusy(btn, true, 'Rewriting…');
  try {
    const others = (state.paper.sections || []).flatMap((s) => (s.questions || []).map((x) => String(x.text || '').slice(0, 140)));
    const res = await api('regenerate', { settings: state.settings, section: { name: section.name, title: section.title }, question: q, avoid: others }, { timeout: 120000 });
    const next = { ...res.question, no: q.no, marks: res.question?.marks ?? q.marks, _regenerated: true };
    section.questions = section.questions.map((x) => (x === q ? next : x));
    state.stale = true;
    renderPaper();
    renderDownloads();
    saveCurrent(false);
    toast(`Question ${q.no} replaced. The PDFs will be rebuilt when you download them.`, 'ok');
  } catch (err) {
    toast(err.message, 'bad');
    setBusy(btn, false);
  }
}

/* ---------------- downloads ---------------- */

function fileBase() {
  const m = state.paper?.exam_meta || {};
  return `${m.subject || 'Paper'}_Class${m.class || state.settings?.class || ''}`.replace(/[^\wऀ-ॿ-]+/g, '_');
}

async function download(kind, btn) {
  if (!state.paper) return;
  if (state.stale || !state.files) {
    setBusy(btn, true, 'Building PDFs…');
    try {
      const res = await api('render', { paper: cleanPaper(state.paper) }, { timeout: 120000 });
      if (!res.files) throw new Error('The PDF builder is not available.');
      state.files = res.files;
      state.stale = false;
    } catch (err) {
      setBusy(btn, false);
      toast(`${err.message} Opening the print dialog instead.`, 'bad');
      printHtml(paperToHtml(cleanPaper(state.paper), kind === 'key'));
      return;
    }
    setBusy(btn, false);
    renderDownloads();
  }
  const f = state.files[kind];
  if (f?.base64) downloadBase64(f.base64, f.filename || `${fileBase()}_${kind === 'key' ? 'AnswerKey' : 'QuestionPaper'}.pdf`);
  else printHtml(paperToHtml(cleanPaper(state.paper), kind === 'key'));
}

function cleanPaper(paper) {
  return JSON.parse(JSON.stringify(paper, (k, v) => (k.startsWith('_') ? undefined : v)));
}

/* ---------------- my papers ---------------- */

function saveCurrent(isNew) {
  if (!state.paper) return;
  const papers = store.get('papers', []);
  if (isNew || !state.savedId) state.savedId = `p_${Date.now().toString(36)}`;
  const record = {
    id: state.savedId,
    created: new Date().toISOString(),
    title: state.paper.exam_meta?.title || `${state.settings?.subject} paper`,
    settings: state.settings,
    stats: state.stats,
    paper: cleanPaper(state.paper),
  };
  const rest = papers.filter((p) => p.id !== record.id);
  if (!store.set('papers', [record, ...rest].slice(0, 25))) toast('Could not save to My papers (browser storage is full or blocked).');
}

function openSaved(id) {
  const rec = store.get('papers', []).find((p) => p.id === id);
  if (!rec) { toast('That saved paper was not found on this device.'); return; }
  state.paper = rec.paper;
  state.settings = rec.settings;
  state.stats = rec.stats || {};
  state.files = null;
  state.stale = true;
  state.savedId = rec.id;
  if (rec.settings) {
    setClass(rec.settings.class);
    setSubject(rec.settings.subject);
    for (const c of rec.settings.chapters || []) {
      const hit = chapters(state.cls, state.subject).find((x) => x.no === c.no && (x.book || null) === (c.book || null));
      if (hit) state.selected.add(hit.id);
    }
    renderChapters();
    $('#marks').value = rec.settings.marks;
    $('#req').value = rec.settings.request || '';
  }
  $('#empty').hidden = true;
  $('#progress').hidden = false;
  $('#progress-bar').hidden = true;
  $('#progress-title').textContent = 'Saved paper';
  $('#progress-time').textContent = new Date(rec.created).toLocaleDateString('en-IN');
  $('#progress-steps').replaceChildren(h('li', {}, 'Opened from My papers. Downloads rebuild the PDFs from this version.'));
  renderDownloads();
  renderPaper();
}

/* ---------------- init ---------------- */

async function loadLibrary() {
  try {
    const res = await api('library', undefined, { timeout: 30000 });
    state.library = res.docs || [];
  } catch {
    state.library = [];
  }
  renderChapters();
}

function init() {
  initStatus();
  for (const b of $$('#class-seg button')) b.addEventListener('click', () => setClass(b.dataset.value));
  for (const b of $$('#mix-seg button')) b.addEventListener('click', () => setMix(b.dataset.value));
  $('#subject').addEventListener('change', (e) => setSubject(e.target.value));
  $('#understand-btn').addEventListener('click', understand);
  $('#generate-btn').addEventListener('click', generate);
  $('#req').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) understand(); });
  $('#dl-paper').addEventListener('click', (e) => download('paper', e.currentTarget));
  $('#dl-key').addEventListener('click', (e) => download('key', e.currentTarget));
  $('#dl-print').addEventListener('click', () => state.paper && printHtml(paperToHtml(cleanPaper(state.paper), false)));

  const p = params();
  if (p.subject && chapters(10, p.subject).length) setSubject(p.subject); else renderChapters();
  setMix('medium');
  loadLibrary();
  if (p.paper) openSaved(p.paper);
  if (p.q) {
    $('#req').value = p.q;
    understand();
  }
}

init();
