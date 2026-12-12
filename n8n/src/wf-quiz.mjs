// Workflow 3: adaptive practice quiz for the student Practice page, written from the textbook RAG store.
import {
  Workflow, T, CONFIG, CREDS, code, PARSE_JSON, NORM, webhookParams, respondParams, codeParams,
  groqParams, geminiParams, embedParams, memoryKey, agentParams,
} from './helpers.mjs';
import { QUIZ_SYSTEM } from './prompts.mjs';

function normalizeQuizRequest() {
  const b = $input.first().json.body || {};
  const SUBJECTS = ['Science', 'Mathematics', 'Social Science', 'English', 'Hindi'];
  const cls = Number(b.class) === 9 ? 9 : 10;
  const subject = SUBJECTS.includes(b.subject) ? b.subject : 'Science';
  const chapter = b.chapter && b.chapter.name
    ? { no: Number(b.chapter.no) || null, name: String(b.chapter.name).slice(0, 80), book: b.chapter.book ? String(b.chapter.book).slice(0, 40) : null }
    : null;
  const topic = String(b.topic || '').slice(0, 200).trim();
  const count = Math.max(3, Math.min(10, Math.round(Number(b.count) || 10)));
  const level = Math.max(400, Math.min(2400, Math.round(Number(b.level) || 1000)));
  // Higher level → harder mix ("practice that adapts").
  const mix = level < 950 ? { easy: 60, medium: 30, hard: 10 } : level < 1150 ? { easy: 30, medium: 50, hard: 20 } : { easy: 10, medium: 50, hard: 40 };
  const where = chapter ? `${chapter.book ? `${chapter.book} ` : ''}chapter ${chapter.no || ''} ${chapter.name}` : '';
  const query = `Class ${cls} ${subject} ${where} ${topic}: key facts, concepts, numericals and examples`.replace(/\s+/g, ' ').trim();
  return [{ json: { cls, subject, chapter, topic, count, level, mix, query, language: subject === 'Hindi' ? 'Hindi' : 'English', started: Date.now() } }];
}

function quizContext() {
  const r = $('Normalize quiz request').first().json;
  const seen = new Set();
  const passages = [];
  const ranked = $input.all()
    .map((i) => ({ d: i.json.document, score: Number(i.json.score) || 0 }))
    .filter((x) => x.d && x.d.pageContent)
    .map((x) => ({ ...x, m: x.d.metadata || {} }))
    .filter((x) => x.m.doc_id !== '__empty__' && (!x.m.subject || norm(x.m.subject) === norm(r.subject)) && (!x.m.class || Number(x.m.class) === r.cls))
    .map((x) => ({ ...x, match: r.chapter && r.chapter.no && Number(x.m.chapter_no) === r.chapter.no ? 1 : 0 }))
    .sort((a, b) => (b.match - a.match) || (b.score - a.score));
  for (const x of ranked) {
    const k = `${x.m.doc_id}|${x.m.page}|${x.d.pageContent.slice(0, 60)}`;
    if (seen.has(k) || passages.length >= 8) continue;
    seen.add(k);
    passages.push({ ref: `P${passages.length + 1}`, doc_id: x.m.doc_id, title: x.m.title || '', chapter: [x.m.chapter_no ? `Ch ${x.m.chapter_no}` : '', x.m.chapter_name || ''].filter(Boolean).join(' '), page: Number(x.m.page) || null, text: x.d.pageContent.replace(/\s+/g, ' ').trim() });
  }
  const context = passages.map((p) => `[${p.ref}] ${p.chapter || p.title} · page ${p.page ?? '?'}\n${p.text}`).join('\n\n');
  const prompt = [
    `CLASS: ${r.cls}`,
    `SUBJECT: ${r.subject}`,
    `CHAPTER: ${r.chapter ? `${r.chapter.book ? `${r.chapter.book} ` : ''}Ch ${r.chapter.no || ''} ${r.chapter.name}` : 'any'}`,
    r.topic ? `TOPIC: ${r.topic}` : '',
    `NUMBER OF QUESTIONS: ${r.count}`,
    `STUDENT LEVEL: ${r.level} (1000 is average) → difficulty mix easy ${r.mix.easy}%, medium ${r.mix.medium}%, hard ${r.mix.hard}%`,
    `LANGUAGE: ${r.language}`,
    context ? `TEXTBOOK PASSAGES:\n${context}` : 'TEXTBOOK PASSAGES: none found. Write from standard NCERT knowledge with "from_book": false and "page": null.',
  ].filter(Boolean).join('\n\n');
  return [{ json: { prompt, passages: passages.map(({ text, ...p }) => p), docs: [...new Set(passages.map((p) => p.title || p.doc_id))] } }];
}

function parseQuiz() {
  const r = $('Normalize quiz request').first().json;
  const ctx = $('Quiz context').first().json;
  const out = parseJson($input.first().json.output) || {};
  const byPage = new Map((ctx.passages || []).filter((p) => p.page).map((p) => [Number(p.page), p]));
  const questions = (Array.isArray(out.questions) ? out.questions : []).map((q) => {
    const options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o).replace(/^\s*\(?[a-dA-D][).]\s+/, '').trim()).filter(Boolean).slice(0, 4);
    let answer = q.answer;
    if (typeof answer === 'string' && /^[a-d]$/i.test(answer.trim())) answer = 'abcd'.indexOf(answer.trim().toLowerCase());
    answer = Number(answer);
    const page = Number(q.page) || null;
    const p = page ? byPage.get(page) : null;
    const fromBook = q.from_book !== false && Boolean(p);
    const diff = String(q.difficulty || '').toLowerCase();
    return {
      q: String(q.q || q.question || '').trim(),
      options,
      answer,
      explanation: String(q.explanation || '').trim(),
      difficulty: ['easy', 'medium', 'hard'].includes(diff) ? diff : 'medium',
      topic: String(q.topic || (r.chapter && r.chapter.name) || r.topic || '').slice(0, 80),
      page: fromBook ? page : null,
      source: fromBook ? { doc_id: p.doc_id, title: p.title, chapter: p.chapter } : null,
      from_book: fromBook,
    };
  }).filter((q) => q.q && q.options.length === 4 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 4);
  if (!questions.length) return [{ json: { ok: false, error: 'Could not build a quiz this time. Please try again.' } }];
  return [{
    json: {
      ok: true,
      title: String(out.title || `Practice · ${(r.chapter && r.chapter.name) || r.subject}`).slice(0, 80),
      class: r.cls,
      subject: r.subject,
      chapter: r.chapter,
      topic: r.topic,
      level: r.level,
      questions: questions.slice(0, r.count),
      stats: { passages: ctx.passages.length, docs: ctx.docs },
      ms: Date.now() - r.started,
    },
  }];
}

export function buildQuiz() {
  const wf = new Workflow('PrkPracticeQuiz1', 'Pariksha · Practice quiz',
    'Adaptive MCQ practice for students, written from the uploaded textbook PDFs.');
  wf.add('Quiz webhook', T.webhook, 2.1, [-200, 0], webhookParams('pariksha/quiz'));
  wf.add('Normalize quiz request', T.code, 2, [40, 0], codeParams(code(normalizeQuizRequest)));
  wf.add('Find passages (quiz)', T.vectorMem, 1.3, [280, 0], { mode: 'load', memoryKey: memoryKey(), prompt: '={{ $json.query }}', topK: 12, includeDocumentMetadata: true }, { alwaysOutputData: true });
  wf.add('Gemini embeddings', T.embedGemini, 1, [300, 240], embedParams(), { credentials: CREDS.gemini });
  wf.add('Quiz context', T.code, 2, [520, 0], codeParams(code(quizContext, {}, NORM)));
  wf.add('Quiz writer', T.agent, 3, [760, 0], agentParams('={{ $json.prompt }}', QUIZ_SYSTEM, { fallback: true, maxIterations: 1 }));
  wf.add('Groq · gpt-oss-120b', T.groq, 1, [700, 240], groqParams(CONFIG.GROQ_BIG, 8192, 0.6), { credentials: CREDS.groq });
  wf.add('Gemini · fallback', T.gemini, 1, [860, 300], geminiParams(8192, 0.5), { credentials: CREDS.gemini });
  wf.add('Parse quiz', T.code, 2, [1080, 0], codeParams(code(parseQuiz, {}, PARSE_JSON)));
  wf.add('Respond · quiz', T.respond, 1.4, [1320, 0], respondParams());

  wf.chain('Quiz webhook', 'Normalize quiz request', 'Find passages (quiz)', 'Quiz context', 'Quiz writer', 'Parse quiz', 'Respond · quiz');
  wf.link('Gemini embeddings', 'Find passages (quiz)', { type: 'ai_embedding' });
  wf.link('Groq · gpt-oss-120b', 'Quiz writer', { type: 'ai_languageModel', inp: 0 });
  wf.link('Gemini · fallback', 'Quiz writer', { type: 'ai_languageModel', inp: 1 });
  return wf;
}
