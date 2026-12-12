// Installs the Pariksha workflows into the local n8n (run with n8n stopped):
//   node install.mjs
// 1. backs up ~/.n8n/database.sqlite
// 2. creates "Serper API (Pariksha)" and "Jina Reader (Pariksha)" header-auth credentials from the
//    keys the old Telegram workflow had inline (skipped if they already exist or no key is found)
// 3. imports + activates the four workflows in ./workflows
// 4. creates the rag-library folders the PDF library workflow writes to
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONFIG, CREDS } from './src/helpers.mjs';

const OLD_WORKFLOW_ID = 'X9T8ZHmZmQuyXIHC'; // "Ai Question paper maker" (Telegram)
const dbPath = join(homedir(), '.n8n', 'database.sqlite');
const workflowsDir = new URL('./workflows/', import.meta.url);

function n8n(...args) {
  // n8n is installed globally (n8n.cmd on Windows). Output is kept short.
  const out = execFileSync(process.platform === 'win32' ? 'n8n.cmd' : 'n8n', args, { encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  return out.split('\n').filter((l) => l.trim() && !/deprecat|DeprecationWarning|ExperimentalWarning|N8N_|Permissions 0644/i.test(l)).slice(-3).join('\n');
}

if (!existsSync(dbPath)) throw new Error(`n8n database not found at ${dbPath}`);

// 1. backup (once per day; each copy is the full database)
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const today = readdirSync(join(homedir(), '.n8n')).find((f) => f.startsWith(`database.backup-pariksha-${stamp.slice(0, 8)}`));
if (today) {
  console.log(`backup: already made today (${today})`);
} else {
  const backup = join(homedir(), '.n8n', `database.backup-pariksha-${stamp}.sqlite`);
  copyFileSync(dbPath, backup);
  console.log(`backup: ${backup}`);
}

// 2. credentials from the old workflow's inline headers
const db = new DatabaseSync(dbPath, { readOnly: true });
const existing = new Set(db.prepare('SELECT id FROM credentials_entity').all().map((r) => r.id));
const old = db.prepare('SELECT nodes FROM workflow_entity WHERE id = ?').get(OLD_WORKFLOW_ID);
db.close();
const headerValue = (nodes, nodeName, headerName) => {
  const node = nodes.find((n) => n.name === nodeName);
  const params = node?.parameters?.headerParameters?.parameters;
  const list = Array.isArray(params) ? params : params ? [params] : [];
  const h = list.find((p) => String(p.name).toLowerCase() === headerName.toLowerCase());
  return h && h.value && !/YOUR_API_KEY/.test(h.value) ? h.value : null;
};
const oldNodes = old ? JSON.parse(old.nodes) : [];
const wanted = [
  { cred: CREDS.serper.httpHeaderAuth, header: 'X-API-KEY', value: headerValue(oldNodes, 'search syllabus', 'X-API-KEY') },
  { cred: CREDS.jina.httpHeaderAuth, header: 'Authorization', value: headerValue(oldNodes, 'text extractor', 'Authorization') },
];
const toImport = wanted.filter((w) => !existing.has(w.cred.id) && w.value)
  .map((w) => ({ id: w.cred.id, name: w.cred.name, type: 'httpHeaderAuth', data: { name: w.header, value: w.value } }));
for (const w of wanted) {
  if (existing.has(w.cred.id)) console.log(`credential exists: ${w.cred.name}`);
  else if (!w.value) console.log(`no key found for ${w.cred.name}; create it in n8n (Header Auth, name ${w.header}) to enable online pattern research`);
}
if (toImport.length) {
  const tmp = join(tmpdir(), `pariksha-creds-${process.pid}.json`);
  try {
    writeFileSync(tmp, JSON.stringify(toImport), { mode: 0o600 });
    console.log(n8n('import:credentials', `--input=${tmp}`));
    console.log(`created credentials: ${toImport.map((c) => c.name).join(', ')}`);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// 3. workflows
console.log(n8n('import:workflow', '--separate', `--input=${workflowsDir.pathname.replace(/^\/([A-Za-z]:)/, '$1')}`));
for (const file of readdirSync(workflowsDir).filter((f) => f.endsWith('.json'))) {
  const id = file.replace(/\.json$/, '');
  n8n('update:workflow', `--id=${id}`, '--active=true');
  console.log(`activated: ${id}`);
}

// 4. library folders
for (const dir of ['docs', 'status']) mkdirSync(join(CONFIG.LIB_DIR, dir), { recursive: true });
console.log(`library: ${CONFIG.LIB_DIR}`);
console.log('done — start n8n with start-pariksha.ps1');
