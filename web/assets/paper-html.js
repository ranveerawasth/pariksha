// Printable exam paper / answer key HTML. Shared by the website (print fallback)
// and the n8n "convert to html" Code node (embedded verbatim by build-workflows.mjs).
// Keep this file free of imports and browser-only APIs.

export function paperToHtml(paper, answerKey) {
  const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const text = (v) => esc(v).replace(/\n/g, '<br>');
  const meta = paper.exam_meta || {};
  const sections = Array.isArray(paper.sections) ? paper.sections : [];
  const letters = 'abcdefghij';
  const optionLetter = (q) => {
    const c = String(q.correct_option ?? '').trim();
    if (/^[A-Ja-j]$/.test(c)) return c.toLowerCase();
    const idx = (q.options || []).findIndex((o) => String(o).trim() === c);
    return idx >= 0 ? letters[idx] : '';
  };
  const where = (q) => [q.chapter, q.topic, q.source && q.source.page ? `p. ${q.source.page}` : '']
    .filter(Boolean).join(' · ');

  const parts = [];
  parts.push(`<!doctype html><html lang="${/[ऀ-ॿ]/.test(JSON.stringify(paper)) ? 'hi' : 'en'}"><head><meta charset="utf-8">
<title>${esc(meta.title || `${meta.subject || ''} paper`)}${answerKey ? ' — answer key' : ''}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Serif+Devanagari:wght@400;700&display=swap">
<style>
  @page { size: A4; margin: 14mm 14mm 16mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #000; font: 12pt/1.45 'Times New Roman', 'Noto Serif Devanagari', serif; }
  .head { text-align: center; border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 12px; }
  .board { font-size: 11pt; letter-spacing: .12em; text-transform: uppercase; }
  .title { font-size: 18pt; font-weight: bold; margin: 4px 0; ${answerKey ? 'color: #b00020;' : ''} }
  .meta { display: flex; justify-content: space-between; font-weight: bold; margin-top: 8px; font-size: 11.5pt; }
  .who { display: flex; gap: 24px; margin: 10px 0 4px; font-size: 11pt; }
  .who span { flex: 1; border-bottom: 1px solid #000; padding-bottom: 2px; }
  .instructions { font-size: 10.5pt; margin: 8px 0 4px; }
  .instructions ol { margin: 4px 0 0 18px; padding: 0; }
  .section { text-align: center; font-weight: bold; margin: 18px 0 10px; padding: 3px 0; border-top: 1px solid #000; border-bottom: 1px solid #000; }
  .section small { display: block; font-weight: normal; font-style: italic; font-size: 10.5pt; }
  .q { display: flex; gap: 8px; margin-bottom: 11px; break-inside: avoid; }
  .no { width: 30px; flex-shrink: 0; font-weight: bold; }
  .body { flex-grow: 1; min-width: 0; text-align: justify; }
  .marks { width: 34px; flex-shrink: 0; text-align: right; font-weight: bold; }
  .opts { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 18px; margin: 4px 0 0 4px; }
  .right { font-weight: bold; text-decoration: underline; }
  .sub { margin: 4px 0 0 12px; }
  .sub div { margin-top: 3px; }
  .ans { margin-top: 5px; padding: 6px 9px; border: 1px solid #555; background: #f4f4f4; font-size: 11pt; }
  .ans ul { margin: 3px 0 0 16px; padding: 0; }
  .tagline { font-size: 9pt; color: #444; margin-top: 3px; font-style: italic; }
  .end { text-align: center; margin-top: 18px; font-weight: bold; }
</style>
<script>window.MathJax = { tex: { inlineMath: [['\\\\(', '\\\\)']] }, svg: { fontCache: 'global' } };</script>
<script async src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg.js"></script>
</head><body>`);

  parts.push(`<div class="head">
  <div class="board">${esc(meta.board || 'CBSE')} pattern · Class ${esc(meta.class || '')}</div>
  <div class="title">${esc(meta.title || meta.subject || 'Question paper')}${answerKey ? ' — Answer key &amp; marking scheme' : ''}</div>
  <div>${esc(meta.subject || '')}${Array.isArray(meta.chapters) && meta.chapters.length ? ` · ${esc(meta.chapters.join(', '))}` : ''}</div>
  <div class="meta"><span>Time: ${esc(meta.time || '')}</span><span>Maximum marks: ${esc(meta.total_marks ?? '')}</span></div>
</div>`);

  if (!answerKey) {
    parts.push('<div class="who"><span>Name:</span><span>Roll no.:</span><span>Section:</span></div>');
    const ins = Array.isArray(meta.general_instructions) ? meta.general_instructions : [];
    if (ins.length) parts.push(`<div class="instructions"><b>General instructions:</b><ol>${ins.map((i) => `<li>${text(i)}</li>`).join('')}</ol></div>`);
  }

  for (const section of sections) {
    parts.push(`<div class="section">${esc(section.name || '')}${section.title ? `<small>${esc(section.title)}</small>` : ''}</div>`);
    for (const q of Array.isArray(section.questions) ? section.questions : []) {
      const right = optionLetter(q);
      let body = `<div>${text(q.text)}</div>`;
      if (Array.isArray(q.options) && q.options.length) {
        body += `<div class="opts">${q.options.map((o, i) => `<div class="${answerKey && letters[i] === right ? 'right' : ''}">(${letters[i]}) ${text(o)}</div>`).join('')}</div>`;
      }
      if (Array.isArray(q.sub_questions) && q.sub_questions.length) {
        body += `<div class="sub">${q.sub_questions.map((s) => `<div><b>(${esc(s.no || '')})</b> ${text(s.text)}${s.marks ? ` <b>[${esc(s.marks)}]</b>` : ''}${answerKey && s.solution ? `<div class="ans">${text(s.solution)}</div>` : ''}</div>`).join('')}</div>`;
      }
      if (answerKey) {
        const points = Array.isArray(q.marking_points) ? q.marking_points : [];
        body += `<div class="ans">${right ? `<b>Answer: (${right})</b> ` : ''}${q.solution ? text(q.solution) : ''}${points.length ? `<ul>${points.map((p) => `<li>${text(p)}</li>`).join('')}</ul>` : ''}</div>`;
        const tags = [q.difficulty ? String(q.difficulty).toUpperCase() : '', where(q), q.from_book === false ? 'not from the uploaded books' : ''].filter(Boolean).join(' · ');
        if (tags) body += `<div class="tagline">${esc(tags)}</div>`;
      }
      parts.push(`<div class="q"><div class="no">${esc(q.no ?? '')}.</div><div class="body">${body}</div><div class="marks">[${esc(q.marks ?? '')}]</div></div>`);
    }
  }
  parts.push('<div class="end">— End of ' + (answerKey ? 'answer key' : 'question paper') + ' —</div></body></html>');
  return parts.join('\n');
}
