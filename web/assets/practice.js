import { $, h, icon, api, toast, store, params, initStatus, chapters, chapterLabel, subjectLabel } from './core.js';

const QUESTION_LEVEL = { easy: 900, medium: 1100, hard: 1300 };
const K = 32;
const state = { quiz: null, index: 0, answers: [], library: [] };

/* ---------------- ratings (per class + subject + chapter) ---------------- */

const keyFor = (q) => `${q.class}|${q.subject}|${q.chapter ? `${q.chapter.book || ''}${q.chapter.no}` : 'all'}`;
const ratings = () => store.get('practice:ratings', {});
const ratingOf = (key) => Math.round(ratings()[key] ?? 1000);

function updateRating(key, difficulty, correct) {
  const all = ratings();
  const r = all[key] ?? 1000;
  const expected = 1 / (1 + 10 ** ((QUESTION_LEVEL[difficulty] - r) / 400));
  const next = r + K * ((correct ? 1 : 0) - expected);
  all[key] = next;
  store.set('practice:ratings', all);
  return Math.round(next - r);
}

/* ---------------- setup ---------------- */

function fillChapters() {
  const cls = Number($('#p-class').value);
  const subject = $('#p-subject').value;
  const list = chapters(cls, subject);
  const inLib = (c) => state.library.some((d) => Number(d.class) === cls && d.subject === subject && Number(d.chapter_no) === c.no && (!c.book || !d.book || d.book === c.book));
  $('#p-chapter').replaceChildren(h('option', { value: '' }, 'Whole subject'), ...list.map((c) => h('option', { value: c.id }, `${chapterLabel(c)}${inLib(c) ? '  ■ PDF' : ''}`)));
  const docs = state.library.filter((d) => Number(d.class) === cls && d.subject === subject);
  $('#p-chapter-note').textContent = docs.length ? '■ PDF = chapter is in your library, so questions come straight from the book.' : 'No PDFs for this subject yet — questions will come from general NCERT knowledge.';
}

async function startQuiz({ cls, subject, chapter, topic, count }) {
  const btn = $('#start-btn');
  btn.disabled = true;
  const key = keyFor({ class: cls, subject, chapter });
  $('#quiz').hidden = false;
  $('#setup').hidden = true;
  $('#quiz').replaceChildren(h('div', { class: 'quiz-body' }, h('p', { class: 'display', style: { fontSize: '24px' } }, 'Writing your quiz from the book…'), h('div', { class: 'busy-bar' })));
  try {
    const res = await api('quiz', { class: cls, subject, chapter, topic, count, level: ratingOf(key) }, { timeout: 150000 });
    state.quiz = res;
    state.index = 0;
    state.answers = [];
    renderQuestion();
  } catch (err) {
    toast(err.message, 'bad');
    $('#quiz').hidden = true;
    $('#setup').hidden = false;
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- quiz ---------------- */

function quizKey() {
  return keyFor(state.quiz);
}

function renderLevel(delta) {
  const q = state.quiz;
  const label = q ? `YOUR LEVEL · ${q.chapter ? `CH ${q.chapter.no}` : subjectLabel(q.subject).toUpperCase()}` : 'YOUR LEVEL';
  $('#level-label').textContent = label;
  $('#level-num').textContent = q ? ratingOf(quizKey()) : 1000;
  const tag = $('#level-delta');
  if (typeof delta === 'number') {
    tag.hidden = false;
    tag.textContent = delta >= 0 ? `+${delta}` : String(delta);
  } else tag.hidden = true;
}

function renderQuestion() {
  const quiz = state.quiz;
  const q = quiz.questions[state.index];
  const total = quiz.questions.length;
  const head = h('div', { class: 'quiz-head' },
    h('div', {},
      h('div', { class: 'label' }, `PRACTICE · ${subjectLabel(quiz.subject).toUpperCase()}${quiz.chapter ? ` · CH ${quiz.chapter.no} ${quiz.chapter.name.toUpperCase()}` : ''}`),
      h('h1', { class: 'display', style: { fontSize: '28px', lineHeight: '1.1', marginTop: '2px' } }, `Question ${state.index + 1} of ${total}`)),
    h('div', { class: 'squares', 'aria-label': `Progress: ${state.answers.length} answered, ${state.answers.filter(Boolean).length} correct` },
      quiz.questions.map((_, i) => h('span', { class: i < state.answers.length ? (state.answers[i] ? 'ok' : 'bad') : (i === state.index ? 'now' : '') }))));
  const options = h('div', { class: 'options' });
  const feedback = h('div');
  const nav = h('div', { class: 'row-between', style: { gap: '16px' } });
  q.options.forEach((opt, i) => {
    const btn = h('button', { type: 'button', class: 'option' }, h('span', { class: 'letter' }, 'ABCD'[i]), h('span', {}, opt));
    btn.addEventListener('click', () => answer(i, options, feedback, nav));
    options.append(btn);
  });
  $('#quiz').replaceChildren(head, h('div', { class: 'quiz-body' }, h('p', { class: 'quiz-q' }, q.q), options, feedback, nav));
  $('#q-diff').replaceChildren(h('span', { class: `tag ${q.difficulty}`, style: { fontSize: '13px' } }, q.difficulty.toUpperCase()));
  $('#q-level').textContent = QUESTION_LEVEL[q.difficulty];
  $('#q-source').textContent = q.from_book ? `Your book · p. ${q.page}` : 'General NCERT';
  renderLevel();
}

function answer(choice, options, feedback, nav) {
  const quiz = state.quiz;
  const q = quiz.questions[state.index];
  const correct = choice === q.answer;
  [...options.children].forEach((b, i) => {
    b.disabled = true;
    if (i === q.answer) { b.classList.add('correct'); b.append(h('span', { class: 'verdict' }, i === choice ? 'YOUR ANSWER ✓' : 'CORRECT')); }
    else if (i === choice) { b.classList.add('wrong'); b.append(h('span', { class: 'verdict' }, 'YOUR ANSWER')); }
  });
  state.answers.push(correct);
  const delta = updateRating(quizKey(), q.difficulty, correct);
  renderLevel(delta);
  logHistory(q, correct);
  const where = [subjectLabel(quiz.subject), quiz.chapter ? `CH ${quiz.chapter.no}` : '', q.topic, q.page ? `P. ${q.page}` : ''].filter(Boolean).join(' · ').toUpperCase();
  feedback.replaceChildren(h('div', { class: `feedback${correct ? '' : ' is-wrong'}` },
    h('div', { class: 'feedback-title' }, h('span', { class: 'box' }, icon(correct ? 'check' : 'x', { size: 18, stroke: 3.5 })), correct ? 'Correct' : 'Not quite'),
    h('p', { style: { fontSize: '17px' } }, q.explanation),
    h('span', { class: 'label', style: { fontSize: '13px' } }, q.from_book ? `${where} →` : `${where} · NOT FROM YOUR BOOKS`)));
  const last = state.index === quiz.questions.length - 1;
  const doubt = h('a', { class: 'btn', href: `student.html?q=${encodeURIComponent(`Explain this: ${q.q}`)}` }, 'Ask a doubt about this');
  const next = h('button', { type: 'button', class: 'btn btn-dark', style: { boxShadow: '4px 4px 0 var(--accent)' } }, last ? 'See my score' : 'Next question', icon('arrow', { size: 18, color: '#fff' }));
  next.addEventListener('click', () => { if (last) finish(); else { state.index++; renderQuestion(); } });
  nav.replaceChildren(doubt, next);
  renderReport();
  next.focus();
}

function finish() {
  const quiz = state.quiz;
  const right = state.answers.filter(Boolean).length;
  const again = h('button', { type: 'button', class: 'btn btn-dark' }, 'Practise again');
  again.addEventListener('click', () => startQuiz({ cls: quiz.class, subject: quiz.subject, chapter: quiz.chapter, topic: quiz.topic, count: quiz.questions.length }));
  const change = h('button', { type: 'button', class: 'btn' }, 'Pick another chapter');
  change.addEventListener('click', () => { $('#quiz').hidden = true; $('#setup').hidden = false; });
  $('#quiz').replaceChildren(
    h('div', { class: 'quiz-head' }, h('div', {}, h('div', { class: 'label' }, 'PRACTICE DONE'), h('h1', { class: 'display', style: { fontSize: '28px' } }, `${right} of ${quiz.questions.length} correct`))),
    h('div', { class: 'quiz-body' },
      h('p', { style: { fontSize: '18px' } }, `Your level for this chapter is now ${ratingOf(quizKey())}. The next quiz will be pitched at that level.`),
      h('div', { class: 'row', style: { gap: '16px' } }, again, change, h('a', { class: 'btn', href: '#report' }, 'See my report'))));
}

/* ---------------- report ---------------- */

function logHistory(q, correct) {
  const quiz = state.quiz;
  const history = store.get('practice:history', []);
  history.push({ at: new Date().toISOString(), class: quiz.class, subject: quiz.subject, chapter: quiz.chapter, topic: q.topic || (quiz.chapter && quiz.chapter.name) || quiz.subject, page: q.page, correct, difficulty: q.difficulty });
  store.set('practice:history', history.slice(-500));
}

function topicRows() {
  const groups = new Map();
  for (const e of store.get('practice:history', [])) {
    const k = `${e.class}|${e.subject}|${e.chapter?.no ?? ''}|${String(e.topic).toLowerCase()}`;
    const g = groups.get(k) || { ...e, right: 0, total: 0, pages: new Set() };
    g.total++;
    if (e.correct) g.right++;
    if (e.page) g.pages.add(e.page);
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => ({ ...g, share: g.right / g.total })).sort((a, b) => a.share - b.share || b.total - a.total);
}

function renderReport() {
  const rows = topicRows();
  const box = $('#report-rows');
  if (!rows.length) {
    box.replaceChildren(h('p', { class: 'empty' }, 'Answer a few practice questions and your weakest topics will show up here.'));
    $('#weak-btn').disabled = true;
    return;
  }
  $('#weak-btn').disabled = false;
  box.replaceChildren(...rows.slice(0, 12).map((g) => {
    const status = g.share < 0.5 ? ['WEAK', 'orange', 'var(--orange)'] : g.share < 0.75 ? ['REVISE', 'medium', 'var(--blue)'] : ['STRONG', 'easy', 'var(--green)'];
    const pct = Math.round(g.share * 100);
    const pages = [...g.pages].sort((a, b) => a - b);
    const practise = h('button', { type: 'button', class: 'btn btn-sm', style: { justifySelf: 'end' } }, pages.length ? `Re-read p. ${pages.slice(0, 3).join(', ')}` : 'Practise this');
    practise.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      startQuiz({ cls: g.class, subject: g.subject, chapter: g.chapter, topic: g.topic, count: 5 });
    });
    practise.title = 'Starts a short quiz on this topic';
    return h('div', { class: 't-row' },
      h('span', {}, h('strong', {}, g.topic), h('span', { class: 't-sub' }, `${subjectLabel(g.subject)}${g.chapter ? ` · CH ${g.chapter.no}` : ''}`.toUpperCase())),
      h('span', { class: 'bar-wrap' }, h('span', { class: 'bar' }, h('span', { class: pct >= 100 ? 'full' : '', style: { width: `${pct}%`, background: status[2] } })), h('span', { class: 'num' }, `${g.right}/${g.total}`)),
      h('span', { class: `tag ${status[1]}`, style: { justifySelf: 'start' } }, status[0]),
      practise);
  }));
}

/* ---------------- init ---------------- */

async function init() {
  initStatus();
  const p = params();
  if (p.class) $('#p-class').value = Number(p.class) === 9 ? '9' : '10';
  else $('#p-class').value = String(store.get('student:class', 10));
  if (p.subject && chapters(10, p.subject).length) $('#p-subject').value = p.subject;
  if (p.count) $('#p-count').value = Number(p.count) <= 5 ? '5' : '10';
  $('#role-tag').textContent = `STUDENT · CLASS ${$('#p-class').value}`;
  $('#p-class').addEventListener('change', () => { fillChapters(); $('#role-tag').textContent = `STUDENT · CLASS ${$('#p-class').value}`; });
  $('#p-subject').addEventListener('change', fillChapters);
  fillChapters();
  if (p.chapter) $('#p-chapter').value = p.chapter;
  $('#start-btn').addEventListener('click', () => {
    const cls = Number($('#p-class').value);
    const subject = $('#p-subject').value;
    const c = chapters(cls, subject).find((x) => x.id === $('#p-chapter').value);
    startQuiz({ cls, subject, chapter: c ? { no: c.no, name: c.name, book: c.book || null } : null, topic: '', count: Number($('#p-count').value) });
  });
  $('#weak-btn').addEventListener('click', () => {
    const weakest = topicRows()[0];
    if (weakest) startQuiz({ cls: weakest.class, subject: weakest.subject, chapter: weakest.chapter, topic: weakest.topic, count: 5 });
  });
  renderReport();
  renderLevel();
  try {
    state.library = (await api('library', undefined, { timeout: 30000 })).docs || [];
    fillChapters();
    if (p.chapter) $('#p-chapter').value = p.chapter;
  } catch { /* the setup still works without the library */ }
  if (p.subject && (p.chapter || p.start)) $('#start-btn').click();
}

init();
