// Workflow 1: website chat → classifier layers (rules → Laya → LLM) → intent handlers, incl. the RAG doubt agent.
import {
  Workflow, T, CONFIG, CREDS, code, PARSE_JSON, NORM, webhookParams, respondParams, codeParams, ifTrue, switchOn,
  setFields, groqParams, geminiParams, embedParams, memoryKey, agentParams,
} from './helpers.mjs';
import { EXTRACTOR_SYSTEM, CLASSIFIER_SYSTEM_TEMPLATE, CLASSIFIER_CATEGORIES, DOUBT_AGENT_SYSTEM } from './prompts.mjs';
import { readFileSync } from 'node:fs';

const INTENT_QUESTION = JSON.parse(readFileSync(new URL('../../laya/intent_question.json', import.meta.url), 'utf8'));

/* ---------------- Code node bodies ---------------- */

function normalizeRequest() {
  const fromChat = $('Chat webhook').isExecuted;
  const body = $input.first().json.body || {};
  const message = String(body.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  const cls = Number(body.class);
  return [{
    json: {
      mode: fromChat ? 'chat' : 'understand',
      message,
      role: body.role === 'teacher' ? 'teacher' : 'student',
      subject: typeof body.subject === 'string' ? body.subject.slice(0, 40) : '',
      class: cls === 9 || cls === 10 ? cls : null,
      sessionId: String(body.sessionId || 'anon').replace(/[^\w-]/g, '').slice(0, 64) || 'anon',
      started: Date.now(),
    },
  }];
}

function layerOneRules() {
  // Layer 1: instant rules for messages no model needs to see (from the old Telegram Switch).
  const j = $input.first().json;
  const t = j.message.toLowerCase().trim();
  const greeting = /^(hi+|hello+|hey+|hii+|namaste|namaskar|नमस्ते|नमस्कार|good (morning|afternoon|evening|night)|thanks?( a lot| so much)?|thank (you|u)|ty|ok(ay)?|bye|help|menu|start)[\s!.?]*$/i;
  let rule = null;
  if (!t) rule = 'unclear';
  else if (greeting.test(t)) rule = 'greeting_help';
  else if (!/[ऀ-ॿ]/.test(t)) {
    const letters = t.replace(/[^a-z]/g, '');
    if (letters.length < 2 && !/\d/.test(t)) rule = 'unclear';
    else if (letters.length >= 5 && !/[aeiouy]/.test(letters)) rule = 'unclear';
  }
  const laya_request = { state: j.message, model: '__LAYA_MODEL__', questions: __INTENT_QUESTION__ };
  return [{ json: { ...j, rule, intent: rule, classified_by: rule ? 'rules' : null, laya_request } }];
}

function readLayaAnswer() {
  // Layer 2: accept Laya only when its top choice clearly beats the runner-up.
  const MIN_MARGIN = __LAYA_MIN_MARGIN__;
  const base = $('Layer 1 · rules').first().json;
  const res = $input.first().json;
  const body = res.body ?? res;
  const ans = body && body.answers && body.answers.intent;
  let laya = { ok: false, error: res.error ? String(res.error.message || res.error).slice(0, 200) : String(body?.detail || 'no answer').slice(0, 200) };
  if (ans && ans.choice) {
    const probs = Object.entries(ans.probabilities || {}).sort((a, b) => b[1] - a[1]);
    const margin = probs.length > 1 ? probs[0][1] - probs[1][1] : 1;
    laya = {
      ok: true,
      label: ans.choice,
      confidence: Number(Number(ans.confidence ?? 0).toFixed(3)),
      top: Number(Number(probs[0]?.[1] ?? 0).toFixed(3)),
      margin: Number(margin.toFixed(3)),
      model: body.routing?.model || null,
      ms: Number(res.headers?.['x-inference-time-ms']) || null,
    };
  }
  const accepted = laya.ok && laya.margin >= MIN_MARGIN;
  return [{ json: { ...base, laya, intent: accepted ? laya.label : null, classified_by: accepted ? 'laya' : null } }];
}

function parseFields() {
  const SUBJECTS = { science: 'Science', physics: 'Science', chemistry: 'Science', biology: 'Science', maths: 'Mathematics', math: 'Mathematics', mathematics: 'Mathematics', 'social science': 'Social Science', sst: 'Social Science', history: 'Social Science', geography: 'Social Science', civics: 'Social Science', 'political science': 'Social Science', economics: 'Social Science', english: 'English', hindi: 'Hindi', 'हिंदी': 'Hindi', 'हिन्दी': 'Hindi', 'विज्ञान': 'Science', 'गणित': 'Mathematics', 'सामाजिक विज्ञान': 'Social Science' };
  const intentNode = $('Intent · paper').isExecuted ? $('Intent · paper') : $('Intent · practice');
  const it = intentNode.first().json;
  const f = parseJson($input.first().json.output) || {};
  const rawClass = String(f.class ?? '').toLowerCase();
  const cls = /\bix\b|\b9\b|9th|nine/.test(rawClass) ? 9 : (/\bx\b|10|ten/.test(rawClass) ? 10 : it.class);
  const rawSubject = String(f.subject ?? '').toLowerCase().trim();
  const subject = SUBJECTS[rawSubject] || (Object.values(SUBJECTS).includes(f.subject) ? f.subject : null) || (Object.values(SUBJECTS).includes(it.subject) ? it.subject : null);
  const chapters = (Array.isArray(f.chapters) ? f.chapters : []).slice(0, 14)
    .map((c) => (typeof c === 'string' ? { no: null, name: c, book: null } : c))
    .filter((c) => c && (c.name || c.no))
    .map((c) => ({ no: Number(c.no) || null, name: String(c.name || '').slice(0, 80), book: c.book ? String(c.book).slice(0, 40) : null }));
  const marks = Number(f.marks) ? Math.max(10, Math.min(100, Math.round(Number(f.marks)))) : null;
  const diff = String(f.difficulty || '').toLowerCase();
  const difficulty = ['easy', 'medium', 'hard'].includes(diff) ? diff : (/tough|difficult|challeng/.test(diff) ? 'hard' : (/simple|basic/.test(diff) ? 'easy' : null));
  const missing = [];
  if (!cls) missing.push('class');
  if (!subject) missing.push('subject');
  return [{
    json: {
      ok: true,
      intent: it.intent,
      mode: it.mode,
      classifier: { by: it.classified_by, laya: it.laya || null },
      fields: {
        board: 'CBSE', class: cls || null, subject, chapters, topics: f.topics ? String(f.topics).slice(0, 300) : null, marks, difficulty,
        time: f.time ? String(f.time).slice(0, 30) : null, question_count: Number(f.question_count) || null,
        language: f.language === 'Hindi' || subject === 'Hindi' ? 'Hindi' : 'English', title: f.title ? String(f.title).slice(0, 100) : null,
      },
      missing,
      message: missing.length ? `Tell me the ${missing.join(' and ')} and I will set up the rest.` : null,
      ms: Date.now() - it.started,
    },
  }];
}

function buildDoubtPrompt() {
  const j = $input.first().json;
  const scope = [j.class ? `Class ${j.class}` : 'Class 9 or 10', j.subject ? j.subject : 'any subject'].join(', ');
  return [{ json: { ...j, prompt: `Student question: ${j.message}\nStudent is asking from: ${scope}.` } }];
}

function formatAnswer() {
  const it = $('Doubt prompt').first().json;
  const out = $input.first().json;
  const parsed = parseJson(out.output);
  const docs = [];
  const collect = (x) => {
    if (!x) return;
    if (typeof x === 'string') {
      const s = x.trim();
      if (s.startsWith('[') || s.startsWith('{')) { try { collect(JSON.parse(s)); } catch (e) { /* not JSON */ } }
      return;
    }
    if (Array.isArray(x)) { x.forEach(collect); return; }
    if (typeof x === 'object') {
      if (x.pageContent !== undefined && x.metadata) { docs.push(x); return; }
      if (typeof x.text === 'string') collect(x.text);
      if (x.observation) collect(x.observation);
      if (x.response) collect(x.response); // n8n 1.121 wraps tool output as [{ response: [{ type, text }] }]
      if (x.content) collect(x.content);
    }
  };
  (out.intermediateSteps || []).forEach((step) => collect(step.observation ?? step));
  const retrieved = docs.filter((d) => d.metadata.doc_id && d.metadata.doc_id !== '__empty__');
  const key = (m) => `${m.doc_id}|${Number(m.page) || ''}`;
  const byKey = new Map(retrieved.map((d) => [key(d.metadata), d]));
  const label = (m) => [m.chapter_no ? `Ch ${m.chapter_no}` : '', m.chapter_name || m.title || ''].filter(Boolean).join(' ');
  const toSource = (d, section) => ({
    doc_id: d.metadata.doc_id, title: d.metadata.title || d.metadata.filename || '', subject: d.metadata.subject || '', class: Number(d.metadata.class) || null,
    chapter: label(d.metadata), page: Number(d.metadata.page) || null, book_type: d.metadata.book_type || 'ncert', section: section || null,
    excerpt: String(d.pageContent || '').replace(/\s+/g, ' ').slice(0, 220),
  });
  let status = parsed?.status === 'not_in_books' ? 'not_in_books' : 'answered';
  let answer = parsed ? String(parsed.answer || '') : String(out.output || '');
  let sources = [];
  for (const s of (parsed?.sources || [])) {
    const d = byKey.get(`${s.doc_id}|${Number(s.page) || ''}`) || retrieved.find((r) => r.metadata.doc_id === s.doc_id);
    if (d && !sources.some((x) => key(x) === key(d.metadata))) sources.push({ ...toSource(d, s.section), key: key(d.metadata) });
  }
  if (!sources.length && status === 'answered') sources = retrieved.slice(0, 2).map((d) => ({ ...toSource(d), key: key(d.metadata) }));
  sources = sources.map(({ key: _k, ...s }) => s);
  if (!retrieved.length) {
    status = 'not_in_books';
    answer = 'I could not find this in the PDFs in your library. Upload the chapter it comes from on the Upload PDF page, then ask again.';
    sources = [];
  }
  return [{
    json: {
      ok: true,
      intent: 'doubt',
      mode: it.mode,
      classifier: { by: it.classified_by, laya: it.laya || null },
      status,
      answer: answer.trim() || 'Sorry, I could not write an answer this time. Please ask again.',
      sources,
      closest_chapter: parsed?.closest_chapter || null,
      follow_ups: (Array.isArray(parsed?.follow_ups) ? parsed.follow_ups : []).slice(0, 3).map((x) => String(x).slice(0, 80)),
      searched: retrieved.length,
      ms: Date.now() - it.started,
    },
  }];
}

function cannedReply() {
  const j = $input.first().json;
  const teacher = j.role === 'teacher';
  const replies = {
    greeting_help: teacher
      ? 'Namaste! Describe the paper you need: class, subject, chapters, marks and difficulty. For example "80 marks class 10 science on electricity and acids, medium". I will fill the form and write the paper with an answer key from your uploaded NCERT PDFs.'
      : 'Namaste! Ask me any doubt from your NCERT books, like "Why does a wire get hot when current flows?", and I will answer from your textbook with the chapter and page. Say "quiz me on electricity" to practise.',
    out_of_scope: 'I can only help with CBSE Class 9-10 studies: question papers, doubts from your NCERT books and practice quizzes. Try asking about a chapter, or say "quiz me on Chapter 11".',
    unclear: 'I did not catch that. Tell me a class and subject, like "Class 10 Maths, polynomials, 20 marks", or ask a question like "What is Ohm\'s law?".',
    doubt: 'That looks like a question about the subject rather than a paper request. Ask it in the student doubt chat and I will answer it from the book.',
  };
  return [{
    json: {
      ok: true,
      intent: j.intent,
      mode: j.mode,
      classifier: { by: j.classified_by || 'rules', laya: j.laya || null },
      message: replies[j.intent] || replies.unclear,
      ms: Date.now() - j.started,
    },
  }];
}

function healthStatus() {
  const r = $input.first().json;
  const up = r && r.status === 'ok';
  return [{
    json: {
      ok: true,
      n8n: 'up',
      laya: up ? { status: 'ok', loaded: r.loaded || [], device: r.device || null } : { status: 'down', error: r?.error ? String(r.error.message || r.error).slice(0, 160) : 'not reachable' },
      time: new Date().toISOString(),
    },
  }];
}

/* ---------------- workflow ---------------- */

export function buildRouter() {
  const wf = new Workflow('PrkIntentRouter1', 'Pariksha · Intent router (Laya) + RAG doubt agent',
    'Website chat and paper requests: rules → Laya classifier → LLM fallback, then the matching handler.');

  wf.note('Note · classifier', [-160, -260], '## Classifier layer\n**Layer 1** rules (greetings, empty, keyboard mash)\n**Layer 2** Laya — local fine-tuned intent model (`laya-serve`, port 8000)\n**Layer 3** n8n Text Classifier on Groq gpt-oss-20b, only when Laya\'s margin is below ' + CONFIG.LAYA_MIN_MARGIN + ' or Laya is offline', { width: 700, height: 180, color: 5 });
  wf.note('Note · handlers', [1660, -260], '## Intent handlers\n- **paper / practice** → "text to json" extractor (from the Telegram automation)\n- **doubt** → RAG agent over the Simple Vector Store `' + CONFIG.MEMORY_KEY + '` (filled by the PDF library workflow)\n- **greeting / off-topic / unclear** → canned replies', { width: 620, height: 180, color: 4 });

  wf.add('Chat webhook', T.webhook, 2.1, [-480, 120], webhookParams('pariksha/chat'));
  wf.add('Understand webhook', T.webhook, 2.1, [-480, 320], webhookParams('pariksha/understand'));
  wf.add('Normalize request', T.code, 2, [-240, 220], codeParams(code(normalizeRequest)));
  wf.add('Layer 1 · rules', T.code, 2, [0, 220], codeParams(code(layerOneRules, { __INTENT_QUESTION__: JSON.stringify(INTENT_QUESTION), __LAYA_MODEL__: CONFIG.LAYA_MODEL })));
  wf.add('Rule matched?', T.switch, 3.3, [240, 220], switchOn('$json.rule', ['greeting_help', 'unclear']));
  wf.add('Layer 2 · Laya classifier', T.http, 4.2, [500, 360], {
    method: 'POST',
    url: CONFIG.LAYA_URL,
    sendBody: true,
    contentType: 'json',
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify($json.laya_request) }}',
    options: { timeout: 20000, response: { response: { fullResponse: true, neverError: true } } },
  }, { onError: 'continueRegularOutput' });
  wf.add('Read Laya answer', T.code, 2, [740, 360], codeParams(code(readLayaAnswer)));
  wf.add('Laya confident?', T.if, 2.2, [980, 360], ifTrue("$json.classified_by === 'laya'", 'laya-confident'));
  wf.add('Route by intent', T.switch, 3.3, [1240, 200], switchOn('$json.intent', ['paper_request', 'practice_quiz', 'doubt', 'greeting_help', 'out_of_scope']));
  wf.add('Layer 3 · LLM fallback', T.classifier, 1.1, [1240, 620], {
    inputText: '={{ $json.message }}',
    categories: { categories: CLASSIFIER_CATEGORIES },
    options: { fallback: 'other', systemPromptTemplate: CLASSIFIER_SYSTEM_TEMPLATE, enableAutoFixing: true },
  });
  wf.add('Groq · gpt-oss-20b', T.groq, 1, [1160, 860], groqParams(CONFIG.GROQ_SMALL, 4096, 0), { credentials: CREDS.groq });

  const intents = [
    ['Intent · paper', 'paper_request', 40],
    ['Intent · practice', 'practice_quiz', 220],
    ['Intent · doubt', 'doubt', 420],
    ['Intent · greeting', 'greeting_help', 620],
    ['Intent · off-topic', 'out_of_scope', 800],
  ];
  for (const [name, intent, y] of intents) {
    wf.add(name, T.set, 3.4, [1520, y], setFields([
      ['intent', intent],
      ['classified_by', "={{ $('Layer 3 · LLM fallback').isExecuted ? 'llm' : ($json.classified_by || 'rules') }}"],
    ]));
  }
  wf.add('Intent · unclear', T.set, 3.4, [1520, 980], setFields([['intent', 'unclear'], ['classified_by', 'rules']]));

  // paper / practice → extractor (the old "text to json" agent)
  wf.add('Extract paper fields (text to json)', T.agent, 3, [1800, 120], agentParams('={{ $json.message }}', EXTRACTOR_SYSTEM, { fallback: false, maxIterations: 1 }));
  wf.add('Parse fields', T.code, 2, [2120, 120], codeParams(code(parseFields, {}, PARSE_JSON)));
  wf.add('Respond · fields', T.respond, 1.4, [2360, 120], respondParams());

  // doubt → RAG agent (chat) or redirect message (teacher's paper box)
  wf.add('From student chat?', T.if, 2.2, [1800, 420], ifTrue("$json.mode === 'chat'", 'doubt-chat'));
  wf.add('Doubt prompt', T.code, 2, [2040, 380], codeParams(code(buildDoubtPrompt)));
  wf.add('RAG doubt agent', T.agent, 3, [2280, 380], agentParams('={{ $json.prompt }}', DOUBT_AGENT_SYSTEM, { fallback: true, maxIterations: 4, steps: true }));
  // The tool loop sends several growing requests within a minute; Groq's free tier caps gpt-oss at
  // 8K tokens/minute, so Gemini leads here and Groq is the fallback.
  wf.add('Gemini · agent', T.gemini, 1, [2160, 640], geminiParams(4096, 0.3), { credentials: CREDS.gemini });
  wf.add('Groq · gpt-oss-120b (fallback)', T.groq, 1, [2300, 760], groqParams(CONFIG.GROQ_BIG, 4096, 0.3), { credentials: CREDS.groq });
  wf.add('Chat memory', T.memory, 1.3, [2420, 640], { sessionIdType: 'customKey', sessionKey: "={{ $('Normalize request').first().json.sessionId }}", contextWindowLength: 4 });
  wf.add('Search textbooks', T.vectorMem, 1.3, [2560, 640], {
    mode: 'retrieve-as-tool',
    toolDescription: 'Search the student\'s uploaded NCERT textbook PDFs. Input: a short search query about the concept (add the subject if known). Returns passages with chapter and page metadata.',
    memoryKey: memoryKey(),
    topK: 4,
    includeDocumentMetadata: true,
  });
  wf.add('Gemini embeddings', T.embedGemini, 1, [2580, 860], embedParams(), { credentials: CREDS.gemini });
  wf.add('Format answer', T.code, 2, [2600, 380], codeParams(code(formatAnswer, {}, PARSE_JSON)));
  wf.add('Respond · answer', T.respond, 1.4, [2840, 380], respondParams());

  // greeting / off-topic / unclear / teacher-doubt → canned reply
  wf.add('Canned reply', T.code, 2, [1800, 800], codeParams(code(cannedReply)));
  wf.add('Respond · reply', T.respond, 1.4, [2040, 800], respondParams());

  // health
  wf.add('Health webhook', T.webhook, 2.1, [-480, 760], webhookParams('pariksha/health', 'GET'));
  wf.add('Ping Laya', T.http, 4.2, [-240, 760], { method: 'GET', url: CONFIG.LAYA_HEALTH, options: { timeout: 4000 } }, { onError: 'continueRegularOutput' });
  wf.add('Health status', T.code, 2, [0, 760], codeParams(code(healthStatus)));
  wf.add('Respond · health', T.respond, 1.4, [240, 760], respondParams());

  // wiring
  wf.link('Chat webhook', 'Normalize request');
  wf.link('Understand webhook', 'Normalize request');
  wf.chain('Normalize request', 'Layer 1 · rules', 'Rule matched?');
  wf.link('Rule matched?', 'Intent · greeting', { out: 0 });
  wf.link('Rule matched?', 'Intent · unclear', { out: 1 });
  wf.link('Rule matched?', 'Layer 2 · Laya classifier', { out: 2 });
  wf.chain('Layer 2 · Laya classifier', 'Read Laya answer', 'Laya confident?');
  wf.link('Laya confident?', 'Route by intent', { out: 0 });
  wf.link('Laya confident?', 'Layer 3 · LLM fallback', { out: 1 });
  wf.link('Groq · gpt-oss-20b', 'Layer 3 · LLM fallback', { type: 'ai_languageModel' });
  intents.forEach(([name], i) => {
    wf.link('Route by intent', name, { out: i });
    wf.link('Layer 3 · LLM fallback', name, { out: i }); // 4 categories + "Other" (= off-topic)
  });
  wf.link('Route by intent', 'Intent · off-topic', { out: 5 }); // Laya label outside the list

  wf.link('Intent · paper', 'Extract paper fields (text to json)');
  wf.link('Intent · practice', 'Extract paper fields (text to json)');
  wf.link('Groq · gpt-oss-20b', 'Extract paper fields (text to json)', { type: 'ai_languageModel' });
  wf.chain('Extract paper fields (text to json)', 'Parse fields', 'Respond · fields');

  wf.link('Intent · doubt', 'From student chat?');
  wf.link('From student chat?', 'Doubt prompt', { out: 0 });
  wf.link('From student chat?', 'Canned reply', { out: 1 });
  wf.chain('Doubt prompt', 'RAG doubt agent', 'Format answer', 'Respond · answer');
  wf.link('Gemini · agent', 'RAG doubt agent', { type: 'ai_languageModel', inp: 0 });
  wf.link('Groq · gpt-oss-120b (fallback)', 'RAG doubt agent', { type: 'ai_languageModel', inp: 1 });
  wf.link('Chat memory', 'RAG doubt agent', { type: 'ai_memory' });
  wf.link('Search textbooks', 'RAG doubt agent', { type: 'ai_tool' });
  wf.link('Gemini embeddings', 'Search textbooks', { type: 'ai_embedding' });

  for (const name of ['Intent · greeting', 'Intent · off-topic', 'Intent · unclear']) wf.link(name, 'Canned reply');
  wf.link('Canned reply', 'Respond · reply');

  wf.chain('Health webhook', 'Ping Laya', 'Health status', 'Respond · health');
  return wf;
}
