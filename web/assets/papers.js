import { $, h, icon, api, toast, setBusy, store, initStatus, downloadBase64, printHtml, fmtDate, subjectLabel } from './core.js';
import { paperToHtml } from './paper-html.js';

function questionCount(paper) {
  return (paper?.sections || []).reduce((n, s) => n + (s.questions || []).length, 0);
}

async function download(rec, btn) {
  setBusy(btn, true, 'Building PDFs…');
  try {
    const res = await api('render', { paper: rec.paper }, { timeout: 120000 });
    if (!res.files) throw new Error('The PDF builder is not available.');
    downloadBase64(res.files.paper.base64, res.files.paper.filename);
    setTimeout(() => downloadBase64(res.files.key.base64, res.files.key.filename), 600);
  } catch (err) {
    toast(`${err.message} Opening the print dialog instead.`, 'bad');
    printHtml(paperToHtml(rec.paper, false));
  } finally {
    setBusy(btn, false);
  }
}

function render() {
  const papers = store.get('papers', []);
  const box = $('#papers');
  if (!papers.length) {
    box.replaceChildren(h('div', { class: 'card', style: { padding: '28px', display: 'flex', flexDirection: 'column', gap: '14px' } },
      h('p', { class: 'display', style: { fontSize: '24px' } }, 'No saved papers yet.'),
      h('p', {}, 'Every paper you generate is saved here automatically.'),
      h('a', { class: 'btn btn-accent', href: 'teacher.html' }, 'Make your first paper →')));
    return;
  }
  box.replaceChildren(...papers.map((rec, i) => {
    const s = rec.settings || {};
    const meta = rec.paper?.exam_meta || {};
    const del = h('button', { type: 'button', class: 'btn btn-sm', 'aria-label': `Delete ${rec.title}` }, icon('trash', { size: 14 }));
    del.addEventListener('click', () => {
      if (!window.confirm(`Delete “${rec.title}” from this device?`)) return;
      store.set('papers', store.get('papers', []).filter((p) => p.id !== rec.id));
      render();
    });
    const dl = h('button', { type: 'button', class: 'btn btn-sm' }, icon('download', { size: 14 }), 'PDFs');
    dl.addEventListener('click', () => download(rec, dl));
    const colors = ['var(--accent)', 'var(--blue)', 'var(--green)', 'var(--orange)'];
    return h('article', { class: 'card', style: { display: 'flex', flexDirection: 'column' } },
      h('div', { style: { background: colors[i % colors.length], borderBottom: 'var(--line)', padding: '16px 20px' } },
        h('div', { class: 'label' }, `CLASS ${s.class || meta.class || ''} · ${subjectLabel(s.subject || meta.subject || '').toUpperCase()}`),
        h('h2', { class: 'display', style: { fontSize: '22px', lineHeight: '1.15', marginTop: '4px' } }, rec.title)),
      h('div', { style: { padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '10px', flexGrow: '1' } },
        h('div', { class: 'row' },
          h('span', { class: 'tag dark' }, `${meta.total_marks ?? s.marks} MARKS`),
          h('span', { class: 'tag' }, `${questionCount(rec.paper)} QUESTIONS`),
          rec.stats?.from_book !== undefined ? h('span', { class: 'tag easy' }, `${rec.stats.from_book} FROM YOUR BOOKS`) : null),
        h('p', { class: 'small' }, (s.chapters || []).map((c) => `Ch ${c.no} ${c.name}`).join(' · ') || s.topics || ''),
        h('p', { class: 'small muted mono' }, `Saved ${fmtDate(rec.created)}`)),
      h('div', { class: 'row', style: { padding: '0 20px 20px', gap: '10px' } },
        h('a', { class: 'btn btn-sm btn-dark', href: `teacher.html?paper=${encodeURIComponent(rec.id)}` }, 'Open'), dl, del));
  }));
}

initStatus();
render();
