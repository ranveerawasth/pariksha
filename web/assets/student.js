import { $, $$, h, icon, api, toast, store, sessionId, params, initStatus, rich, chapters, matchChapters, subjectLabel } from './core.js';

const state = {
  cls: Number(store.get('student:class', 10)) === 9 ? 9 : 10,
  subject: '',
  busy: false,
  library: [],
  libraryLoaded: false,
};

const INTENT_LABEL = {
  paper_request: 'PAPER REQUEST',
  practice_quiz: 'PRACTICE',
  doubt: 'DOUBT',
  greeting_help: 'HELLO',
  out_of_scope: 'OFF TOPIC',
  unclear: 'UNCLEAR',
};

function classifierTag(res) {
  const c = res.classifier || {};
  const by = String(c.by || '').toUpperCase();
  const pct = c.by === 'laya' && c.laya?.top ? ` ${Math.round(c.laya.top * 100)}%` : '';
  return h('span', { class: 'intent-tag', title: c.by === 'llm' && c.laya?.label ? `Laya guessed “${c.laya.label}” but was not sure, so the LLM classifier decided.` : 'Which classifier layer read this message' },
    `${INTENT_LABEL[res.intent] || 'INTENT'} · ${by}${pct}`);
}

/* ---------------- rendering ---------------- */

function userBubble(text) {
  return h('div', { class: 'bubble-user' }, text);
}

function botCard(stripText, stripClass, res, ...body) {
  return h('div', { class: 'bubble-bot' },
    h('div', { class: `bubble-strip ${stripClass}` }, h('span', {}, stripText), res ? classifierTag(res) : null),
    h('div', { class: 'bubble-body' }, ...body));
}

function chip(label, onclick, { accent = false } = {}) {
  return h('button', { type: 'button', class: `btn btn-sm${accent ? ' btn-accent' : ''}`, onclick }, label);
}

function sourceCard(s) {
  const where = [subjectLabel(s.subject), s.chapter].filter(Boolean).join(' · ');
  const details = h('details', {},
    h('summary', { class: 'source-card', style: { cursor: 'pointer', listStyle: 'none' } },
      h('span', { class: 'src' }, icon('book', { size: 20, stroke: 2.5 }), h('span', {}, h('strong', {}, where || s.title), s.section ? ` — ${s.section}` : '', s.book_type === 'other' ? ' (not NCERT)' : '')),
      h('span', { class: 'pg' }, s.page ? `P. ${s.page} →` : 'SOURCE →')),
    s.excerpt ? h('p', { class: 'small', style: { padding: '10px 14px 0', fontStyle: 'italic' } }, `“${s.excerpt}…”`) : null);
  return details;
}

function renderAnswer(question, res) {
  switch (res.intent) {
    case 'doubt': {
      if (res.status === 'not_in_books') {
        const closest = res.closest_chapter;
        return botCard(`NOT IN YOUR ${res.searched ? '' : 'UPLOADED '}BOOKS`, 'orange', res,
          rich(res.answer),
          closest ? h('div', { class: 'row' }, h('span', { class: 'label' }, 'CLOSEST IN YOUR SYLLABUS:'), chip(closest, () => ask(`Explain the main ideas of ${closest}`), { accent: true })) : null,
          !res.searched ? h('a', { class: 'btn btn-sm', href: 'upload.html' }, 'Upload chapter PDFs →') : null);
      }
      return botCard('FROM YOUR BOOK', '', res,
        rich(res.answer),
        ...(res.sources || []).map(sourceCard),
        res.follow_ups?.length ? h('div', { class: 'row' }, res.follow_ups.map((f) => chip(f, () => ask(f)))) : null);
    }
    case 'practice_quiz': {
      const f = res.fields || {};
      const cls = Number(f.class) || state.cls;
      const subject = f.subject || state.subject || 'Science';
      const hit = matchChapters(cls, subject, f.chapters || [])[0];
      const q = new URLSearchParams({ class: cls, subject, ...(hit ? { chapter: hit.id } : {}), ...(f.question_count ? { count: f.question_count } : {}) });
      return botCard('PRACTICE QUIZ', 'green', res,
        h('p', {}, `Let’s practise ${hit ? `Ch ${hit.no} ${hit.name}` : subjectLabel(subject)}${f.question_count ? ` with ${f.question_count} questions` : ''}. Questions get harder as you get them right.`),
        h('div', { class: 'row' }, h('a', { class: 'btn btn-sm btn-dark', href: `practice.html?${q}` }, 'Start the quiz →')));
    }
    case 'paper_request':
      return botCard('PAPER REQUEST', 'blue', res,
        h('p', {}, 'That sounds like a full question paper with an answer key. Teachers can make one in the paper maker, or you can practise the same chapters here.'),
        h('div', { class: 'row' },
          h('a', { class: 'btn btn-sm btn-dark', href: `teacher.html?q=${encodeURIComponent(question)}` }, 'Open the paper maker →'),
          chip('Practise instead', () => ask(`Quiz me on ${question}`))));
    default:
      return botCard(res.intent === 'out_of_scope' ? 'ONLY STUDIES HERE' : 'PARIKSHA', 'white', res, rich(res.message || ''));
  }
}

function errorCard(question, err) {
  return botCard('SOMETHING WENT WRONG', 'orange', null, h('p', {}, err.message), h('div', { class: 'row' }, chip('Try again', () => ask(question))));
}

function scrollDown() {
  const log = $('#log');
  log.scrollTop = log.scrollHeight;
}

function welcome() {
  $('#log').append(botCard('PARIKSHA', 'white', null,
    h('p', {}, 'Ask any doubt from your NCERT books. I answer only from the PDFs in your library and show the chapter and page.'),
    h('div', { class: 'row' }, ['Why does a wire get hot when current flows?', 'What is a neutralisation reaction?', 'Quiz me on Chapter 11'].map((s) => chip(s, () => ask(s))))));
}

/* ---------------- asking ---------------- */

async function ask(text) {
  const question = String(text || '').trim();
  if (!question || state.busy) return;
  state.busy = true;
  $('#ask').value = '';
  $('#ask-btn').disabled = true;
  const log = $('#log');
  log.append(userBubble(question));
  const typing = h('div', { class: 'bubble-bot', style: { width: 'auto' } }, h('div', { class: 'bubble-body' }, h('span', { class: 'typing', 'aria-label': 'Pariksha is thinking' }, h('span'), h('span'), h('span'))));
  log.append(typing);
  scrollDown();
  try {
    const res = await api('chat', { message: question, role: 'student', subject: state.subject, class: state.cls, sessionId: sessionId() }, { timeout: 120000 });
    typing.replaceWith(renderAnswer(question, res));
    remember(question, res);
  } catch (err) {
    typing.replaceWith(errorCard(question, err));
  } finally {
    state.busy = false;
    $('#ask-btn').disabled = false;
    scrollDown();
    $('#ask').focus();
  }
}

function remember(question, res) {
  const list = store.get('doubts', []).filter((d) => d.q !== question);
  list.unshift({ q: question, at: new Date().toISOString(), res });
  store.set('doubts', list.slice(0, 12));
  renderRecent();
}

function renderRecent() {
  const list = store.get('doubts', []);
  const ul = $('#recent');
  if (!list.length) {
    ul.replaceChildren(h('li', {}, h('span', { class: 'small muted', style: { display: 'block', padding: '12px 18px' } }, 'Your doubts will show up here.')));
    return;
  }
  ul.replaceChildren(...list.map((d) => {
    const s = d.res?.sources?.[0];
    const meta = d.res?.intent === 'doubt' && s ? `${subjectLabel(s.subject)} · ${s.chapter}`.toUpperCase() : (INTENT_LABEL[d.res?.intent] || '');
    return h('li', {}, h('button', {
      type: 'button',
      onclick: () => {
        $('#log').append(userBubble(d.q), renderAnswer(d.q, d.res));
        scrollDown();
      },
    }, d.q, h('span', { class: 'meta' }, meta)));
  }));
}

/* ---------------- filters ---------------- */

function setClass(cls) {
  state.cls = Number(cls) === 9 ? 9 : 10;
  store.set('student:class', state.cls);
  for (const b of $$('#class-seg button')) b.setAttribute('aria-pressed', String(Number(b.dataset.value) === state.cls));
  $('#role-tag').textContent = `STUDENT · CLASS ${state.cls}`;
  updateLibraryLine();
}

function setSubject(subject) {
  state.subject = subject;
  for (const b of $$('#subject-filter button')) b.setAttribute('aria-pressed', String(b.dataset.value === subject));
  updateLibraryLine();
}

function updateLibraryLine() {
  if (!state.libraryLoaded) return;
  const docs = state.library.filter((d) => Number(d.class) === state.cls && (!state.subject || d.subject === state.subject));
  const ready = docs.filter((d) => d.status === 'ready').length;
  $('#library-line').textContent = docs.length
    ? `Searching ${ready} of ${docs.length} PDF${docs.length === 1 ? '' : 's'} for Class ${state.cls}${state.subject ? ` ${subjectLabel(state.subject)}` : ''}.`
    : `No PDFs for Class ${state.cls}${state.subject ? ` ${subjectLabel(state.subject)}` : ''} in the library yet.`;
}

async function init() {
  initStatus();
  for (const b of $$('#class-seg button')) b.addEventListener('click', () => setClass(b.dataset.value));
  for (const b of $$('#subject-filter button')) b.addEventListener('click', () => setSubject(b.dataset.value));
  $('#composer').addEventListener('submit', (e) => { e.preventDefault(); ask($('#ask').value); });
  setClass(state.cls);
  renderRecent();
  welcome();
  const p = params();
  if (p.q) ask(p.q);
  try {
    state.library = (await api('library', undefined, { timeout: 30000 })).docs || [];
    state.libraryLoaded = true;
    updateLibraryLine();
  } catch {
    $('#library-line').textContent = 'Could not reach your library right now — answers may say “not in your books”.';
  }
}

init();
