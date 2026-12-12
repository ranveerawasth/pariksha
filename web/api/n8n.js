// Vercel Function: forwards the website's API calls to the n8n webhooks.
// The browser only ever calls /api/n8n?op=<name>; the backend URL stays in the
// N8N_WEBHOOK_BASE env var, e.g. https://<tunnel>.ngrok-free.app/webhook
// Swapping n8n for another backend later only means changing BACKEND_ROUTES below.

const BACKEND_ROUTES = {
  health: { method: 'GET', path: 'pariksha/health' },
  understand: { method: 'POST', path: 'pariksha/understand' },
  chat: { method: 'POST', path: 'pariksha/chat' },
  paper: { method: 'POST', path: 'pariksha/paper' },
  regenerate: { method: 'POST', path: 'pariksha/regenerate' },
  render: { method: 'POST', path: 'pariksha/render' },
  quiz: { method: 'POST', path: 'pariksha/quiz' },
  upload: { method: 'POST', path: 'pariksha/upload' },
  library: { method: 'GET', path: 'pariksha/library' },
  'library-delete': { method: 'POST', path: 'pariksha/library/delete' },
  reindex: { method: 'POST', path: 'pariksha/reindex' },
};

// Stay under the 300 s Vercel limit so we can still answer with a readable error.
const UPSTREAM_TIMEOUT_MS = 285000;

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const route = BACKEND_ROUTES[req.query.op];
  if (!route) return res.status(404).json({ ok: false, error: 'Unknown operation.' });
  if (req.method !== route.method) return res.status(405).json({ ok: false, error: `Use ${route.method} for ${req.query.op}.` });

  const base = (process.env.N8N_WEBHOOK_BASE || '').trim().replace(/\/+$/, '');
  if (!base) return res.status(503).json({ ok: false, error: 'The backend URL (N8N_WEBHOOK_BASE) is not configured on Vercel.' });

  const headers = {
    accept: 'application/json',
    'user-agent': 'pariksha-vercel-proxy',
    'ngrok-skip-browser-warning': '1',
  };
  let body;
  if (route.method === 'POST') {
    headers['content-type'] = 'application/json';
    body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(`${base}/${route.path}`, { method: route.method, headers, body, signal: controller.signal });
    const text = await upstream.text();
    const type = upstream.headers.get('content-type') || '';
    if (type.includes('application/json')) {
      return res.status(upstream.status).setHeader('content-type', 'application/json').send(text);
    }
    // ngrok and n8n answer some failures with HTML or plain text; keep the API JSON-only.
    const offline = /ERR_NGROK_3200|endpoint .* is offline|tunnel .* not found/i.test(text);
    const status = upstream.ok ? 502 : upstream.status;
    return res.status(offline ? 503 : status).json({
      ok: false,
      error: offline ? 'The n8n backend is offline (the ngrok tunnel is not running).' : `Backend returned a non-JSON response (${upstream.status}).`,
      detail: text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300),
    });
  } catch (err) {
    const timedOut = err.name === 'AbortError';
    return res.status(timedOut ? 504 : 502).json({
      ok: false,
      error: timedOut ? 'The backend took longer than the 5 minute limit.' : 'Could not reach the n8n backend.',
      detail: timedOut ? undefined : err.message,
    });
  } finally {
    clearTimeout(timer);
  }
}
