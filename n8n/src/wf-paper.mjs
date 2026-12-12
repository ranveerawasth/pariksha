// Workflow 2: the old Telegram question-paper automation, driven by the website instead,
// and grounded in the uploaded textbook PDFs (RAG).
import { readFileSync } from 'node:fs';
import {
  Workflow, T, CONFIG, CREDS, code, PARSE_JSON, NORM, webhookParams, respondParams, codeParams, ifTrue,
  groqParams, geminiParams, embedParams, memoryKey, agentParams, httpHeaderAuth,
} from './helpers.mjs';
import { PAPER_SYSTEM, FIXER_SYSTEM, REGEN_SYSTEM, CHECKER_SYSTEM } from './prompts.mjs';

// The same printable-paper generator the website uses for its print fallback.
const PAPER_HTML = readFileSync(new URL('../../web/assets/paper-html.js', import.meta.url), 'utf8')
  .replace(/^\/\/.*$/gm, '')
  .replace('export function paperToHtml', 'function paperToHtml')
  .trim();

/* ---------------- Code node bodies ---------------- */

function normalizeSettings() {
  const b = $input.first().json.body || {};
  const SUBJECTS = ['Science', 'Mathematics', 'Social Science', 'English', 'Hindi'];
  const cls = Number(b.class) === 9 ? 9 : (Number(b.class) === 10 ? 10 : null);
  const subject = SUBJECTS.includes(b.subject) ? b.subject : null;
  const chapters = (Array.isArray(b.chapters) ? b.chapters : []).slice(0, 14).filter((c) => c && c.name)
    .map((c) => ({ no: Number(c.no) || null, name: String(c.name).slice(0, 80), book: c.book ? String(c.book).slice(0, 40) : null }));
  const topics = String(b.topics || '').slice(0, 300).trim();
  const marks = Math.max(10, Math.min(100, Math.round(Number(b.marks) || 80)));
  const m = b.mix || {};
  let mix = { easy: Number(m.easy) || 0, medium: Number(m.medium) || 0, hard: Number(m.hard) || 0 };
  const sum = mix.easy + mix.medium + mix.hard;
  mix = sum > 0 ? { easy: Math.round((mix.easy * 100) / sum), medium: Math.round((mix.medium * 100) / sum), hard: 0 } : { easy: 30, medium: 50, hard: 0 };
  mix.hard = 100 - mix.easy - mix.medium;
  const defaultTime = marks >= 70 ? '3 hours' : marks >= 50 ? '2 hours' : marks >= 30 ? '1 hour' : '40 minutes';
  let error = null;
  if (!cls) error = 'Pick Class 9 or Class 10.';
  else if (!subject) error = 'Pick a subject.';
  else if (!chapters.length && !topics) error = 'Pick at least one chapter or type the topics to cover.';
  const o = b.options || {};
  const settings = {
    board: 'CBSE', class: cls, subject, chapters, topics, marks,
    time: String(b.time || defaultTime).slice(0, 30),
    difficulty: ['easy', 'medium', 'hard'].includes(b.difficulty) ? b.difficulty : 'medium',
    mix,
    options: { cbse_pattern: o.cbse_pattern !== false, case_based: o.case_based !== false, research_online: o.research_online === true },
    title: String(b.title || '').slice(0, 100).trim(),
    request: String(b.request || '').slice(0, 600).trim(),
    language: subject === 'Hindi' || b.language === 'Hindi' ? 'Hindi' : 'English',
    avoid: (Array.isArray(b.avoid) ? b.avoid : []).slice(0, 25).map((s) => String(s).slice(0, 120)),
  };
  // Exact section blueprint (CBSE 2024-25 pattern scaled to the target), so the marks always add up.
  const languages = subject === 'English' || subject === 'Hindi';
  const base = languages
    ? [['A', 'Reading', 25], ['B', 'Writing and grammar', 25], ['C', 'Literature', 50]]
    : [['A', 'Multiple choice and assertion-reason', 20, 1, 'mcq'], ['B', 'Very short answer', 5, 2, 'very_short'], ['C', 'Short answer', 6, 3, 'short'], ['D', 'Long answer', 4, 5, 'long'], ['E', settings.options.case_based ? 'Case-based' : 'Long answer', 3, 4, settings.options.case_based ? 'case_study' : 'long']];
  let blueprint;
  if (languages) {
    let left = marks;
    blueprint = base.map(([letter, title, share], i) => {
      const m = i === base.length - 1 ? left : Math.round((marks * share) / 100);
      left -= m;
      return { section: `Section ${letter}`, title, marks: m };
    });
  } else {
    const rows = base.map(([letter, title, count, each, type]) => ({ letter, title, each, type, count: Math.round((count * marks) / 80) }));
    const total = () => rows.reduce((n, r) => n + r.count * r.each, 0);
    rows[0].count += marks - total();
    while (rows[0].count < 2) {
      const drop = [...rows].slice(1).reverse().find((r) => r.count > 0);
      if (!drop) break;
      drop.count -= 1;
      rows[0].count += drop.each;
    }
    let next = 1;
    blueprint = rows.filter((r) => r.count > 0).map((r) => {
      const from = next;
      const to = next + r.count - 1;
      next = to + 1;
      const ar = r.type === 'mcq' ? Math.round(r.count * 0.1) : 0;
      const types = r.type === 'mcq'
        ? (ar ? `Q${from}–Q${to - ar} MCQ, Q${to - ar + 1}–Q${to} assertion-reason` : `Q${from}–Q${to} MCQ`)
        : r.type === 'case_study' ? 'case studies with sub-parts 1 + 1 + 2' : r.type.replace('_', ' ');
      return { section: `Section ${r.letter}`, title: r.title, count: r.count, each: r.each, marks: r.count * r.each, types, from, to };
    });
  }
  settings.blueprint = settings.options.cbse_pattern ? blueprint : null;
  const now = new Date();
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const search_query = `CBSE Class ${cls} ${subject} sample question paper marking scheme ${y}-${String(y + 1).slice(2)} filetype:pdf`;
  return [{ json: { settings, error, search_query, started: Date.now() } }];
}

function badRequest() {
  return [{ json: { ok: false, error: $input.first().json.error } }];
}

function chapterQueries() {
  const { settings } = $input.first().json;
  const base = `Class ${settings.class} ${settings.subject}`;
  const label = (c) => (c.book ? `${c.book} chapter ${c.no} ${c.name}` : `chapter ${c.no} ${c.name}`);
  let queries = settings.chapters.map((c) => ({
    query: `${base} ${label(c)}: key concepts, definitions, laws, formulas, examples and activities${settings.topics ? `; ${settings.topics}` : ''}`,
    chapter: c,
  }));
  if (!queries.length) {
    queries = settings.topics.split(/[,;]+/).map((t) => t.trim()).filter(Boolean).slice(0, 4).map((t) => ({ query: `${base}: ${t}`, chapter: null }));
  }
  return queries.map((q) => ({ json: q }));
}

function buildTextbookContext() {
  const settings = $('Normalize settings').first().json.settings;
  const queries = $('Chapter queries').all().map((i) => i.json);
  // Keeps the generator's prompt under ~7K tokens: Groq's free tier rejects gpt-oss requests above 8K tokens/minute.
  const MAX_PER_QUERY = 6;
  const MAX_CHARS = 10000;
  const subjectOk = (m) => !m.subject || norm(m.subject) === norm(settings.subject);
  const classOk = (m) => !m.class || Number(m.class) === Number(settings.class);
  const TOP_K = 8; // must match "Find textbook passages"
  const groups = queries.map(() => []);
  const seen = new Set();
  $input.all().forEach((item, idx) => {
    const d = item.json.document;
    if (!d || !d.pageContent) return;
    const m = d.metadata || {};
    if (m.doc_id === '__empty__' || !subjectOk(m) || !classOk(m)) return;
    const k = `${m.doc_id}|${m.page}|${d.pageContent.slice(0, 80)}`;
    if (seen.has(k)) return;
    seen.add(k);
    // Assign the passage to the chapter it belongs to; fall back to the query that fetched it.
    let q = queries.findIndex((x) => x.chapter && x.chapter.no && Number(m.chapter_no) === Number(x.chapter.no)
      && (!x.chapter.book || !m.book || x.chapter.book === m.book));
    const chapterMatch = q >= 0 ? 1 : 0;
    if (q < 0) {
      const pi = Array.isArray(item.pairedItem) ? item.pairedItem[0] : item.pairedItem;
      q = pi && typeof pi.item === 'number' && groups[pi.item] ? pi.item : Math.min(groups.length - 1, Math.floor(idx / TOP_K));
    }
    groups[q].push({ d, m, score: Number(item.json.score) || 0, chapterMatch });
  });
  const sorted = groups.map((g) => g.sort((a, b) => (b.chapterMatch - a.chapterMatch) || (b.score - a.score)).slice(0, MAX_PER_QUERY));
  const passages = [];
  let chars = 0;
  for (let r = 0; r < MAX_PER_QUERY; r++) {
    for (const g of sorted) {
      const x = g[r];
      if (!x || chars > MAX_CHARS) continue;
      const text = x.d.pageContent.replace(/\s+/g, ' ').trim();
      chars += text.length;
      passages.push({
        ref: `P${passages.length + 1}`, doc_id: x.m.doc_id, title: x.m.title || x.m.filename || '',
        chapter: [x.m.chapter_no ? `Ch ${x.m.chapter_no}` : '', x.m.chapter_name || ''].filter(Boolean).join(' '),
        page: Number(x.m.page) || null, book_type: x.m.book_type || 'ncert', text,
      });
    }
  }
  const context = passages.map((p) => `[${p.ref}] ${p.chapter || p.title} · page ${p.page ?? '?'}${p.book_type === 'other' ? ' · not NCERT' : ''}\n${p.text}`).join('\n\n');
  const docs = [...new Set(passages.map((p) => p.title || p.doc_id))];
  return [{ json: { settings, context, passages: passages.map(({ text, ...p }) => p), stats: { passages: passages.length, docs } } }];
}

function pickBestSource() {
  // Same selection rules the old "best searcher" agent followed, done in code.
  const res = $input.first().json;
  const settings = $('Normalize settings').first().json.settings;
  const organic = Array.isArray(res.organic) ? res.organic : [];
  const subject = settings.subject.toLowerCase().split(' ')[0];
  const indexPage = /download subject ?wise|all subjects|academics unit home|list of papers|download here/i;
  const tier1 = /(cbseacademic\.nic\.in|cbse\.gov\.in|ncert\.nic\.in)/i;
  const tier2 = /(jagranjosh\.com|aglasem\.com|selfstudys\.com|learncbse\.in)/i;
  const tier3 = /(byjus\.com|toppr\.com|vedantu\.com)/i;
  const scored = organic.map((r) => {
    const url = String(r.link || '');
    const text = `${r.title || ''} ${r.snippet || ''}`;
    let score = 0;
    if (/\.pdf($|\?)|\/pdf\//i.test(url)) score += 4;
    if (/sqp|sample|blue ?print|marking/i.test(url + text)) score += 2;
    if (text.toLowerCase().includes(subject) || url.toLowerCase().includes(subject.slice(0, 4))) score += 2;
    if (tier1.test(url)) score += 4; else if (tier2.test(url)) score += 1;
    if (tier3.test(url)) score -= 3;
    if (indexPage.test(text)) score -= 5;
    return { url, title: r.title || '', score };
  }).sort((a, b) => b.score - a.score);
  const best = scored[0] && scored[0].score >= 6 ? scored[0] : null;
  return [{ json: { url: best ? best.url : null, title: best ? best.title : null, candidates: scored.slice(0, 5) } }];
}

function patternNotes() {
  const src = $('Pick best source').first().json;
  const r = $input.first().json;
  const text = typeof r.data === 'string' ? r.data : '';
  const keep = /(section|marks?\b|mcq|multiple choice|questions?|case[- ]based|competency|assertion|internal choice|very short|short answer|long answer|blue ?print|weightage|unit)/i;
  let notes = '';
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (!line || line.length > 400 || !keep.test(line)) continue;
    if (notes.length + line.length > 2000) break;
    notes += `${line}\n`;
  }
  notes = notes.trim();
  return [{ json: { pattern_notes: notes || null, pattern_source: notes ? src.url : null } }];
}

function assemblePrompt() {
  const { settings } = $('Normalize settings').first().json;
  const ctx = $('Build textbook context').first().json;
  const pattern = $('Pattern notes').isExecuted ? $('Pattern notes').first().json : null;
  const chapterNames = settings.chapters.map((c) => (c.book ? `${c.book} Ch ${c.no} ${c.name}` : `Ch ${c.no} ${c.name}`)).join('; ');
  const lines = [
    `BOARD: ${settings.board}`,
    `CLASS: ${settings.class}`,
    `SUBJECT: ${settings.subject}`,
    `CHAPTERS: ${chapterNames || 'not specified'}`,
    `FOCUS TOPICS: ${settings.topics || 'none'}`,
    `TARGET MARKS: ${settings.marks}`,
    `TIME: ${settings.time}`,
    `DIFFICULTY MIX (share of marks): easy ${settings.mix.easy}%, medium ${settings.mix.medium}%, hard ${settings.mix.hard}%`,
    `FOLLOW CBSE SECTION PATTERN: ${settings.options.cbse_pattern ? 'yes' : 'no'}`,
    `INCLUDE CASE-BASED QUESTIONS: ${settings.options.case_based ? 'yes' : 'no'}`,
    `LANGUAGE OF THE PAPER: ${settings.language}`,
    `TITLE: ${settings.title || 'write a short title'}`,
  ];
  let check = `The marks must add up to exactly ${settings.marks}.`;
  if (settings.blueprint) {
    const rows = settings.blueprint.map((b) => (b.count
      ? `- ${b.section} (${b.title}): Q${b.from}–Q${b.to}, exactly ${b.count} question${b.count > 1 ? 's' : ''} × ${b.each} mark${b.each > 1 ? 's' : ''} = ${b.marks} marks [${b.types}]`
      : `- ${b.section} (${b.title}): ${b.marks} marks`));
    lines.push(`BLUEPRINT — follow it exactly, it already adds up to ${settings.marks} marks:\n${rows.join('\n')}`);
    const last = settings.blueprint[settings.blueprint.length - 1];
    if (last.to) check = `Write every question from Q1 to Q${last.to}; the marks must add up to exactly ${settings.marks}.`;
  }
  if (settings.request) lines.push(`TEACHER'S REQUEST: "${settings.request}"`);
  if (settings.avoid.length) lines.push(`DO NOT REPEAT THESE RECENTLY USED QUESTIONS:\n- ${settings.avoid.join('\n- ')}`);
  if (pattern && pattern.pattern_notes) lines.push(`BOARD PATTERN NOTES (from ${pattern.pattern_source}):\n${pattern.pattern_notes}`);
  lines.push(ctx.context
    ? `TEXTBOOK PASSAGES:\n${ctx.context}`
    : 'TEXTBOOK PASSAGES: none found in the library. Write from standard NCERT knowledge and mark every question "from_book": false.');
  lines.push(`TASK: Write the full paper and its answer key as JSON. ${check}`);
  return [{ json: { prompt: lines.join('\n\n') } }];
}

function convertToHtml() {
  const ctxNode = $('Build textbook context').isExecuted ? $('Build textbook context').first().json : null;
  const settings = $('Normalize settings').isExecuted ? $('Normalize settings').first().json.settings : null;
  const input = $input.first().json;
  const raw = input.output ?? (input.body && input.body.paper) ?? input.paper;
  const fail = (error) => [{ json: { success: false, error, raw_output: typeof raw === 'string' ? raw.slice(0, 120000) : JSON.stringify(raw ?? '').slice(0, 120000) } }];
  const paper = parseJson(raw);
  if (!paper || typeof paper !== 'object') return fail('Could not find a JSON object in the model output.');
  if (!paper.exam_meta) return fail("JSON parsed but 'exam_meta' is missing.");
  if (!Array.isArray(paper.sections) || !paper.sections.length) return fail("JSON parsed but the 'sections' array is missing.");

  const byRef = new Map((ctxNode ? ctxNode.passages : []).map((p) => [p.ref, p]));
  let no = 0;
  let total = 0;
  let count = 0;
  let fromBook = 0;
  for (const section of paper.sections) {
    section.questions = (Array.isArray(section.questions) ? section.questions : []).filter((q) => q && q.text);
    for (const q of section.questions) {
      q.no = ++no;
      count++;
      q.marks = Number(q.marks) || 0;
      total += q.marks;
      const diff = String(q.difficulty || '').toLowerCase();
      q.difficulty = ['easy', 'medium', 'hard'].includes(diff) ? diff : 'medium';
      if (q.correct_option !== undefined && q.correct_option !== null && q.correct_option !== '') {
        const c = String(q.correct_option).trim().replace(/[()]/g, '').toLowerCase();
        q.correct_option = /^[a-j]$/.test(c) ? c : c.charAt(0);
      }
      if (!Array.isArray(q.marking_points)) q.marking_points = q.marking_points ? [String(q.marking_points)] : [];
      if (ctxNode) {
        const ref = q.source && (q.source.ref || q.source.passage);
        const p = ref ? byRef.get(String(ref).toUpperCase().replace(/[[\]\s]/g, '')) : null;
        if (p && q.from_book !== false) {
          q.source = { ref: p.ref, page: p.page, doc_id: p.doc_id, title: p.title };
          q.from_book = true;
          if (!q.chapter && p.chapter) q.chapter = p.chapter;
        } else {
          q.source = null;
          q.from_book = false;
        }
      }
      if (q.from_book) fromBook++;
    }
  }
  const meta = paper.exam_meta;
  if (settings) {
    meta.board = meta.board || settings.board;
    meta.class = String(settings.class);
    meta.subject = meta.subject || settings.subject;
    meta.total_marks = settings.marks;
    meta.time = meta.time || settings.time;
    if (settings.title) meta.title = settings.title;
    if (!Array.isArray(meta.chapters) || !meta.chapters.length) meta.chapters = settings.chapters.map((c) => `Ch ${c.no} ${c.name}`);
  }
  if (!meta.title) meta.title = `${meta.subject || 'Question'} paper`;
  const stats = { marks_target: settings ? settings.marks : Number(meta.total_marks) || total, marks_total: total, questions: count, from_book: fromBook };
  const base = `${meta.subject || 'Paper'}_Class${meta.class || ''}`.replace(/[^\wऀ-ॿ-]+/g, '_');
  return [
    { json: { success: true, kind: 'paper', filename: `${base}_QuestionPaper`, html: paperToHtml(paper, false), paper, stats } },
    { json: { success: true, kind: 'key', filename: `${base}_AnswerKey`, html: paperToHtml(paper, true) } },
  ];
}

function mcqCheckPrompt() {
  const conv = $('convert to html1').isExecuted ? $('convert to html1') : $('convert to html');
  const paper = conv.first().json.paper;
  const mcqs = [];
  for (const s of paper.sections) {
    for (const q of s.questions || []) {
      if (q.type === 'mcq' && Array.isArray(q.options) && q.options.length) {
        mcqs.push({ no: q.no, text: q.text, options: q.options, correct_option: q.correct_option, chapter: q.chapter || null });
      }
    }
  }
  const meta = paper.exam_meta || {};
  return [{ json: { count: mcqs.length, prompt: `Subject: ${meta.subject || ''}, Class ${meta.class || ''}\n\nMCQS:\n${JSON.stringify(mcqs)}` } }];
}

function applyMcqFixes() {
  // Second-model check: apply the moderator's minimal fixes, then rebuild both HTML documents.
  const conv = $('convert to html1').isExecuted ? $('convert to html1') : $('convert to html');
  const items = conv.all().map((i) => i.json);
  const paper = items[0].paper;
  const stats = { ...items[0].stats, mcq_checked: 0, mcq_fixed: 0 };
  if ($('MCQ checker').isExecuted) {
    stats.mcq_checked = $('MCQ check prompt').first().json.count;
    const out = parseJson($('MCQ checker').first().json.output) || {};
    const all = paper.sections.flatMap((s) => s.questions || []);
    for (const issue of Array.isArray(out.issues) ? out.issues : []) {
      const q = all.find((x) => x.no === Number(issue.no) && x.type === 'mcq');
      const f = issue.fix || {};
      const letter = String(f.correct_option || '').trim().replace(/[()]/g, '').toLowerCase();
      if (!q || !Array.isArray(f.options) || f.options.length !== 4 || !/^[a-d]$/.test(letter)) continue;
      if (f.text) q.text = String(f.text);
      q.options = f.options.map((o) => String(o).replace(/^\s*\(?[a-dA-D][).]\s+/, ''));
      q.correct_option = letter;
      if (f.solution) q.solution = String(f.solution);
      q.marking_points = [`(${letter}) ${q.options['abcd'.indexOf(letter)]} (1)`];
      q.checked_fix = String(issue.problem || 'fixed by the checker').slice(0, 200);
      stats.mcq_fixed++;
    }
  }
  return [
    { json: { ...items[0], paper, stats, html: paperToHtml(paper, false) } },
    { json: { ...items[1], html: paperToHtml(paper, true) } },
  ];
}

function packageResponse() {
  const convItems = $('Apply MCQ fixes').all();
  const first = convItems[0].json;
  const pdfs = $input.all();
  const file = (i) => (pdfs[i] && pdfs[i].json && pdfs[i].json.base64 && convItems[i]
    ? { filename: `${convItems[i].json.filename}.pdf`, base64: pdfs[i].json.base64 } : null);
  const files = { paper: file(0), key: file(1) };
  const pdfOk = Boolean(files.paper && files.key);
  const settingsNode = $('Normalize settings').isExecuted ? $('Normalize settings').first().json : null;
  const ctx = $('Build textbook context').isExecuted ? $('Build textbook context').first().json : null;
  const pattern = $('Pattern notes').isExecuted ? $('Pattern notes').first().json : null;
  const research = settingsNode ? settingsNode.settings.options.research_online : false;
  const warnings = [];
  if (!pdfOk) warnings.push(`The PDF builder did not run, so use Print to save the paper as PDF. ${String((pdfs[0] && pdfs[0].json && pdfs[0].json.error) || '').slice(0, 160)}`.trim());
  if (ctx && !ctx.stats.passages) warnings.push('No matching chapter PDFs were found in your library, so the questions were written from general NCERT knowledge.');
  return [{
    json: {
      ok: true,
      paper: first.paper,
      files: pdfOk ? files : null,
      html: pdfOk ? null : { paper: convItems[0].json.html, key: convItems[1] ? convItems[1].json.html : null },
      stats: {
        ...first.stats,
        passages: ctx ? ctx.stats.passages : 0,
        docs: ctx ? ctx.stats.docs : [],
        pattern_source: pattern && pattern.pattern_source
          ? `official sample paper (${pattern.pattern_source})`
          : (research ? 'internal CBSE pattern (the online check found nothing usable)' : 'internal CBSE pattern'),
        repaired: $('convert to html1').isExecuted,
        model: 'gpt-oss-120b on Groq',
        ms: settingsNode ? Date.now() - settingsNode.started : null,
      },
      warnings,
    },
  }];
}

function failedResponse() {
  return [{ json: { ok: false, error: 'The model returned a paper that could not be read, even after repair. Please try again.', detail: String($input.first().json.error || '').slice(0, 200) } }];
}

function regenerateRequest() {
  const b = $input.first().json.body || {};
  const s = b.settings || {};
  const q = b.question || {};
  const sec = b.section || {};
  const cls = Number(s.class) === 9 ? 9 : 10;
  const subject = String(s.subject || 'Science').slice(0, 40);
  const chapter = String(q.chapter || '').slice(0, 80);
  const query = `Class ${cls} ${subject} ${chapter} ${q.topic || ''} ${String(q.text || '').slice(0, 160)}`.replace(/\s+/g, ' ').trim();
  return [{
    json: {
      settings: { class: cls, subject, language: s.language === 'Hindi' ? 'Hindi' : 'English' },
      question: { type: String(q.type || 'short'), text: String(q.text || '').slice(0, 1500), marks: Number(q.marks) || 1, difficulty: String(q.difficulty || 'medium'), chapter, topic: String(q.topic || '').slice(0, 80) },
      section: { name: String(sec.name || '').slice(0, 40), title: String(sec.title || '').slice(0, 100) },
      avoid: (Array.isArray(b.avoid) ? b.avoid : []).slice(0, 60).map((x) => String(x).slice(0, 140)),
      query,
      started: Date.now(),
    },
  }];
}

function regenerateContext() {
  const r = $('Regenerate request').first().json;
  const seen = new Set();
  const passages = [];
  for (const item of $input.all()) {
    const d = item.json.document;
    if (!d || !d.pageContent) continue;
    const m = d.metadata || {};
    if (m.doc_id === '__empty__') continue;
    if (m.subject && norm(m.subject) !== norm(r.settings.subject)) continue;
    if (m.class && Number(m.class) !== r.settings.class) continue;
    const k = `${m.doc_id}|${m.page}`;
    if (seen.has(k) || passages.length >= 5) continue;
    seen.add(k);
    passages.push({ ref: `P${passages.length + 1}`, doc_id: m.doc_id, title: m.title || '', chapter: [m.chapter_no ? `Ch ${m.chapter_no}` : '', m.chapter_name || ''].filter(Boolean).join(' '), page: Number(m.page) || null, text: d.pageContent.replace(/\s+/g, ' ').trim() });
  }
  const q = r.question;
  const context = passages.map((p) => `[${p.ref}] ${p.chapter || p.title} · page ${p.page ?? '?'}\n${p.text}`).join('\n\n');
  const prompt = [
    `CLASS: ${r.settings.class}`,
    `SUBJECT: ${r.settings.subject}`,
    `LANGUAGE: ${r.settings.language}`,
    `SECTION: ${r.section.name}${r.section.title ? ` — ${r.section.title}` : ''}`,
    `REPLACE THIS QUESTION (type ${q.type}, ${q.marks} marks, ${q.difficulty}${q.chapter ? `, ${q.chapter}` : ''}${q.topic ? `, topic ${q.topic}` : ''}):\n${q.text}`,
    r.avoid.length ? `AVOID (already in the paper):\n- ${r.avoid.join('\n- ')}` : '',
    context ? `TEXTBOOK PASSAGES:\n${context}` : 'TEXTBOOK PASSAGES: none found. Write from standard NCERT knowledge with "from_book": false.',
  ].filter(Boolean).join('\n\n');
  return [{ json: { prompt, passages: passages.map(({ text, ...p }) => p) } }];
}

function parseQuestion() {
  const r = $('Regenerate request').first().json;
  const ctx = $('Regenerate context').first().json;
  const q = parseJson($input.first().json.output);
  if (!q || !q.text) return [{ json: { ok: false, error: 'The model did not return a usable question. Try again.' } }];
  q.type = q.type || r.question.type;
  q.marks = r.question.marks;
  const diff = String(q.difficulty || r.question.difficulty).toLowerCase();
  q.difficulty = ['easy', 'medium', 'hard'].includes(diff) ? diff : 'medium';
  if (q.correct_option) {
    const c = String(q.correct_option).trim().replace(/[()]/g, '').toLowerCase();
    q.correct_option = /^[a-j]$/.test(c) ? c : c.charAt(0);
  }
  if (!Array.isArray(q.marking_points)) q.marking_points = q.marking_points ? [String(q.marking_points)] : [];
  const ref = q.source && q.source.ref ? String(q.source.ref).toUpperCase().replace(/[[\]\s]/g, '') : null;
  const p = ref ? ctx.passages.find((x) => x.ref === ref) : null;
  if (p && q.from_book !== false) {
    q.source = { ref: p.ref, page: p.page, doc_id: p.doc_id, title: p.title };
    q.from_book = true;
    q.chapter = q.chapter || p.chapter;
  } else {
    q.source = null;
    q.from_book = false;
  }
  q.chapter = q.chapter || r.question.chapter;
  return [{ json: { ok: true, question: q, ms: Date.now() - r.started } }];
}

/* ---------------- workflow ---------------- */

export function buildPaper() {
  const wf = new Workflow('PrkPaperGen00001', 'Pariksha · Paper generator (web)',
    'Question paper + answer key from the website: textbook RAG, optional board-pattern research, Groq paper generator, JSON repair, HTML → PDF.');

  wf.note('Note · lineage', [-420, -300], '## From the Telegram automation\nTelegram Trigger → **Paper webhook** (website).\n"best searcher" agent (Llama 4 Scout, now shut down on Groq) → **Pick best source** code with the same rules.\nNew: textbook passages from the RAG store feed the generator, and each question cites its page.\nTelegram "Send a document" → **JSON response** with both PDFs (base64).', { width: 760, height: 220, color: 5 });

  // ---- /paper
  wf.add('Paper webhook', T.webhook, 2.1, [-420, 0], webhookParams('pariksha/paper'));
  wf.add('Normalize settings', T.code, 2, [-180, 0], codeParams(code(normalizeSettings)));
  wf.add('Settings valid?', T.if, 2.2, [60, 0], ifTrue('!$json.error', 'settings-valid'));
  wf.add('Bad request', T.code, 2, [300, 200], codeParams(code(badRequest)));
  wf.add('Respond · bad request', T.respond, 1.4, [540, 200], respondParams(400));
  wf.add('Chapter queries', T.code, 2, [300, -20], codeParams(code(chapterQueries)));
  wf.add('Find textbook passages', T.vectorMem, 1.3, [540, -20], { mode: 'load', memoryKey: memoryKey(), prompt: '={{ $json.query }}', topK: 8, includeDocumentMetadata: true }, { alwaysOutputData: true });
  wf.add('Gemini embeddings', T.embedGemini, 1, [560, 220], embedParams(), { credentials: CREDS.gemini });
  wf.add('Build textbook context', T.code, 2, [800, -20], codeParams(code(buildTextbookContext, {}, NORM)));
  wf.add('Research pattern online?', T.if, 2.2, [1040, -20], ifTrue('$json.settings.options.research_online === true', 'research'));
  wf.add('search syllabus', T.http, 4.2, [1280, -200], {
    method: 'POST',
    url: 'https://google.serper.dev/search',
    ...httpHeaderAuth('serper'),
    sendBody: true,
    contentType: 'json',
    specifyBody: 'json',
    jsonBody: "={{ JSON.stringify({ q: $('Normalize settings').first().json.search_query, num: 10 }) }}",
    options: { timeout: 15000 },
  }, { onError: 'continueRegularOutput', credentials: CREDS.serper });
  wf.add('Pick best source', T.code, 2, [1500, -200], codeParams(code(pickBestSource)));
  wf.add('Has source?', T.if, 2.2, [1720, -200], ifTrue('!!$json.url', 'has-source'));
  wf.add('text extractor', T.http, 4.2, [1940, -300], {
    method: 'GET',
    url: '=https://r.jina.ai/{{ $json.url }}',
    ...httpHeaderAuth('jina'),
    sendHeaders: true,
    headerParameters: { parameters: [{ name: 'X-Return-Format', value: 'markdown' }] },
    options: { timeout: 30000, response: { response: { responseFormat: 'text' } } },
  }, { onError: 'continueRegularOutput', credentials: CREDS.jina });
  wf.add('Pattern notes', T.code, 2, [2160, -300], codeParams(code(patternNotes)));
  wf.add('Assemble prompt', T.code, 2, [2380, -20], codeParams(code(assemblePrompt)));
  wf.add('Paper generator', T.agent, 3, [2620, -20], agentParams('={{ $json.prompt }}', PAPER_SYSTEM, { fallback: true, maxIterations: 1 }));
  wf.add('Groq · gpt-oss-120b', T.groq, 1, [2540, 240], groqParams(CONFIG.GROQ_BIG, 64000, 0.5), { credentials: CREDS.groq });
  wf.add('Gemini · fallback', T.gemini, 1, [2700, 360], geminiParams(65536, 0.4), { credentials: CREDS.gemini });
  wf.add('convert to html', T.code, 2, [2960, -20], codeParams(code(convertToHtml, {}, `${PAPER_HTML}\n${PARSE_JSON}`)));
  wf.add('If1', T.if, 2.2, [3200, -20], ifTrue('$json.success === true', 'converted'));
  wf.add('json fixer', T.agent, 3, [3420, 180], agentParams('=Here is the BROKEN JSON:\n{{ $json.raw_output }}\nand the error:\n{{ $json.error }}\nPlease fix it and return valid JSON.', FIXER_SYSTEM, { fallback: true, maxIterations: 1 }));
  wf.add('Groq · gpt-oss-20b', T.groq, 1, [3360, 420], groqParams(CONFIG.GROQ_SMALL, 64000, 0.2), { credentials: CREDS.groq });
  wf.add('convert to html1', T.code, 2, [3740, 180], codeParams(code(convertToHtml, {}, `${PAPER_HTML}\n${PARSE_JSON}`)));
  wf.add('Repaired?', T.if, 2.2, [3960, 180], ifTrue('$json.success === true', 'repaired'));
  wf.add('Check MCQs?', T.if, 2.2, [4180, -20], ifTrue("$('Paper webhook').isExecuted", 'check-mcqs'));
  wf.add('MCQ check prompt', T.code, 2, [4400, -200], codeParams(code(mcqCheckPrompt)));
  wf.add('MCQ checker', T.agent, 3, [4620, -200], agentParams('={{ $json.prompt }}', CHECKER_SYSTEM, { fallback: true, maxIterations: 1 }), { onError: 'continueRegularOutput' });
  wf.add('Gemini · checker', T.gemini, 1, [4560, 40], geminiParams(8192, 0.1), { credentials: CREDS.gemini });
  wf.add('Apply MCQ fixes', T.code, 2, [4940, -20], codeParams(code(applyMcqFixes, {}, `${PAPER_HTML}\n${PARSE_JSON}`)));
  wf.add('Failed response', T.code, 2, [4180, 360], codeParams(code(failedResponse)));
  wf.add('Respond · failed', T.respond, 1.4, [4400, 360], respondParams(502));
  wf.add('HTML to PDF', T.htmlToPdf, 1, [5160, -20], { operation: 'convert', htmlSource: 'field', htmlFieldName: 'html', filename: '={{ $json.filename }}.pdf', format: 'A4', orientation: 'portrait', margin: 12, printBackground: true }, { onError: 'continueRegularOutput', alwaysOutputData: true });
  wf.add('PDF → base64', T.extract, 1.1, [5380, -20], { operation: 'binaryToPropery', binaryPropertyName: 'data', destinationKey: 'base64', options: {} }, { onError: 'continueRegularOutput', alwaysOutputData: true });
  wf.add('Package response', T.code, 2, [5600, -20], codeParams(code(packageResponse)));
  wf.add('Respond · paper', T.respond, 1.4, [5820, -20], respondParams());

  // ---- /render (rebuild PDFs for an edited paper)
  wf.add('Render webhook', T.webhook, 2.1, [2620, -420], webhookParams('pariksha/render'));

  // ---- /regenerate (one question)
  wf.add('Regenerate webhook', T.webhook, 2.1, [-420, 640], webhookParams('pariksha/regenerate'));
  wf.add('Regenerate request', T.code, 2, [-180, 640], codeParams(code(regenerateRequest)));
  wf.add('Find passages (regenerate)', T.vectorMem, 1.3, [60, 640], { mode: 'load', memoryKey: memoryKey(), prompt: '={{ $json.query }}', topK: 8, includeDocumentMetadata: true }, { alwaysOutputData: true });
  wf.add('Regenerate context', T.code, 2, [300, 640], codeParams(code(regenerateContext, {}, NORM)));
  wf.add('Write one question', T.agent, 3, [540, 640], agentParams('={{ $json.prompt }}', REGEN_SYSTEM, { fallback: true, maxIterations: 1 }));
  wf.add('Groq · gpt-oss-120b (short)', T.groq, 1, [480, 880], groqParams(CONFIG.GROQ_BIG, 8192, 0.7), { credentials: CREDS.groq });
  wf.add('Parse question', T.code, 2, [860, 640], codeParams(code(parseQuestion, {}, PARSE_JSON)));
  wf.add('Respond · question', T.respond, 1.4, [1100, 640], respondParams());

  // wiring: /paper
  wf.chain('Paper webhook', 'Normalize settings', 'Settings valid?');
  wf.link('Settings valid?', 'Chapter queries', { out: 0 });
  wf.link('Settings valid?', 'Bad request', { out: 1 });
  wf.link('Bad request', 'Respond · bad request');
  wf.chain('Chapter queries', 'Find textbook passages', 'Build textbook context', 'Research pattern online?');
  wf.link('Gemini embeddings', 'Find textbook passages', { type: 'ai_embedding' });
  wf.link('Research pattern online?', 'search syllabus', { out: 0 });
  wf.link('Research pattern online?', 'Assemble prompt', { out: 1 });
  wf.chain('search syllabus', 'Pick best source', 'Has source?');
  wf.link('Has source?', 'text extractor', { out: 0 });
  wf.link('Has source?', 'Assemble prompt', { out: 1 });
  wf.chain('text extractor', 'Pattern notes', 'Assemble prompt');
  wf.chain('Assemble prompt', 'Paper generator', 'convert to html', 'If1');
  wf.link('Groq · gpt-oss-120b', 'Paper generator', { type: 'ai_languageModel', inp: 0 });
  wf.link('Gemini · fallback', 'Paper generator', { type: 'ai_languageModel', inp: 1 });
  wf.link('If1', 'Check MCQs?', { out: 0 });
  wf.link('If1', 'json fixer', { out: 1 });
  wf.link('Groq · gpt-oss-20b', 'json fixer', { type: 'ai_languageModel', inp: 0 });
  wf.link('Gemini · fallback', 'json fixer', { type: 'ai_languageModel', inp: 1 });
  wf.chain('json fixer', 'convert to html1', 'Repaired?');
  wf.link('Repaired?', 'Check MCQs?', { out: 0 });
  wf.link('Repaired?', 'Failed response', { out: 1 });
  wf.link('Failed response', 'Respond · failed');
  // second-model check of every MCQ (skipped for /render)
  wf.link('Check MCQs?', 'MCQ check prompt', { out: 0 });
  wf.link('Check MCQs?', 'Apply MCQ fixes', { out: 1 });
  wf.chain('MCQ check prompt', 'MCQ checker', 'Apply MCQ fixes');
  wf.link('Gemini · checker', 'MCQ checker', { type: 'ai_languageModel', inp: 0 });
  wf.link('Groq · gpt-oss-20b', 'MCQ checker', { type: 'ai_languageModel', inp: 1 });
  wf.chain('Apply MCQ fixes', 'HTML to PDF', 'PDF → base64', 'Package response', 'Respond · paper');
  // /render reuses the converter and PDF steps
  wf.link('Render webhook', 'convert to html');
  // /regenerate
  wf.chain('Regenerate webhook', 'Regenerate request', 'Find passages (regenerate)', 'Regenerate context', 'Write one question', 'Parse question', 'Respond · question');
  wf.link('Gemini embeddings', 'Find passages (regenerate)', { type: 'ai_embedding' });
  wf.link('Groq · gpt-oss-120b (short)', 'Write one question', { type: 'ai_languageModel', inp: 0 });
  wf.link('Gemini · fallback', 'Write one question', { type: 'ai_languageModel', inp: 1 });
  return wf;
}
