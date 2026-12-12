// Helpers for generating n8n workflow JSON (n8n 1.121). Node IDs are derived from
// workflow + node name, so re-importing a rebuilt workflow updates it in place.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const CONFIG = {
  LAYA_URL: 'http://127.0.0.1:8000/v1/systemone',
  LAYA_HEALTH: 'http://127.0.0.1:8000/health',
  LAYA_MODEL: 'pariksha',
  // Laya answers below this top-1 vs top-2 probability margin go to the LLM classifier.
  // Fine-tuned checkpoint on the 65 held-out eval messages: 63/65 correct; at 0.7 it keeps 63, 62 correct.
  LAYA_MIN_MARGIN: 0.7,
  // On-disk textbook library (install.mjs creates it). The workflows never bake this path in:
  // they read PARIKSHA_LIB_DIR at runtime, which start-pariksha.ps1 sets to the same folder.
  LIB_DIR: (process.env.PARIKSHA_LIB_DIR || fileURLToPath(new URL('../../rag-library', import.meta.url))).replace(/\\/g, '/'),
  LIB_DIR_EXPR: '{{ $env.PARIKSHA_LIB_DIR }}',
  MEMORY_KEY: 'pariksha_textbooks',
  EMBED_MODEL: 'models/gemini-embedding-001',
  GROQ_BIG: 'openai/gpt-oss-120b',
  GROQ_SMALL: 'openai/gpt-oss-20b',
  GEMINI_MODEL: 'models/gemini-2.5-flash',
};

// Credentials already in the local n8n (Groq, Gemini) plus two header-auth ones the
// import script creates from the keys the old Telegram workflow had inline.
export const CREDS = {
  groq: { groqApi: { id: 'lYba6NenJfA2hUy6', name: 'Groq account' } },
  gemini: { googlePalmApi: { id: 'QYSFeFOQ1HttzI6e', name: 'Google Gemini(PaLM) Api account' } },
  serper: { httpHeaderAuth: { id: 'PrkSerperHeader1', name: 'Serper API (Pariksha)' } },
  jina: { httpHeaderAuth: { id: 'PrkJinaHeader001', name: 'Jina Reader (Pariksha)' } },
};

export const T = {
  webhook: 'n8n-nodes-base.webhook',
  respond: 'n8n-nodes-base.respondToWebhook',
  code: 'n8n-nodes-base.code',
  if: 'n8n-nodes-base.if',
  switch: 'n8n-nodes-base.switch',
  set: 'n8n-nodes-base.set',
  http: 'n8n-nodes-base.httpRequest',
  extract: 'n8n-nodes-base.extractFromFile',
  convert: 'n8n-nodes-base.convertToFile',
  file: 'n8n-nodes-base.readWriteFile',
  loop: 'n8n-nodes-base.splitInBatches',
  wait: 'n8n-nodes-base.wait',
  n8nTrigger: 'n8n-nodes-base.n8nTrigger',
  form: 'n8n-nodes-base.formTrigger',
  sticky: 'n8n-nodes-base.stickyNote',
  agent: '@n8n/n8n-nodes-langchain.agent',
  classifier: '@n8n/n8n-nodes-langchain.textClassifier',
  groq: '@n8n/n8n-nodes-langchain.lmChatGroq',
  gemini: '@n8n/n8n-nodes-langchain.lmChatGoogleGemini',
  embedGemini: '@n8n/n8n-nodes-langchain.embeddingsGoogleGemini',
  vectorMem: '@n8n/n8n-nodes-langchain.vectorStoreInMemory',
  loader: '@n8n/n8n-nodes-langchain.documentDefaultDataLoader',
  splitter: '@n8n/n8n-nodes-langchain.textSplitterRecursiveCharacterTextSplitter',
  memory: '@n8n/n8n-nodes-langchain.memoryBufferWindow',
  htmlToPdf: 'n8n-nodes-html-to-pdf-free.htmlToPdf',
};

export function uuidFrom(...parts) {
  const h = createHash('sha1').update(parts.join('::')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export class Workflow {
  constructor(id, name, description) {
    this.id = id;
    this.name = name;
    this.description = description;
    this.nodes = [];
    this.connections = {};
  }

  add(name, type, typeVersion, position, parameters = {}, extra = {}) {
    if (this.nodes.some((n) => n.name === name)) throw new Error(`${this.name}: duplicate node "${name}"`);
    const node = { parameters, id: uuidFrom(this.id, name), name, type, typeVersion, position, ...extra };
    if ((type === T.webhook || type === T.form) && !node.webhookId) node.webhookId = uuidFrom(this.id, name, 'webhook');
    this.nodes.push(node);
    return name;
  }

  note(name, position, content, { width = 420, height = 200, color = 7 } = {}) {
    return this.add(name, T.sticky, 1, position, { content, height, width, color });
  }

  link(from, to, { out = 0, inp = 0, type = 'main' } = {}) {
    for (const n of [from, to]) if (!this.nodes.some((x) => x.name === n)) throw new Error(`${this.name}: unknown node "${n}"`);
    const byType = (this.connections[from] ??= {});
    const outs = (byType[type] ??= []);
    while (outs.length <= out) outs.push([]);
    outs[out].push({ node: to, type, index: inp });
  }

  /** chain('A', 'B', 'C') links A→B→C on main output 0. */
  chain(...names) {
    for (let i = 0; i < names.length - 1; i++) this.link(names[i], names[i + 1]);
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      versionId: uuidFrom(this.id, JSON.stringify(this.nodes), JSON.stringify(this.connections)),
      nodes: this.nodes,
      connections: this.connections,
      active: false,
      settings: { executionOrder: 'v1', saveManualExecutions: true, callerPolicy: 'workflowsFromSameOwner' },
      pinData: {},
      meta: { templateCredsSetupCompleted: true, description: this.description },
      tags: [],
    };
  }
}

/** Body of a real JS function as Code-node source, with __PLACEHOLDER__ substitution. */
export function code(fn, replacements = {}, prelude = '') {
  const src = fn.toString();
  let body = src.slice(src.indexOf('{') + 1, src.lastIndexOf('}'));
  const lines = body.split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
  body = lines.map((l) => l.slice(indent)).join('\n').trimEnd();
  for (const [k, v] of Object.entries({ ...COMMON_REPLACEMENTS, ...replacements })) body = body.split(k).join(String(v));
  return `${prelude ? `${prelude.trim()}\n\n` : ''}${body}\n`;
}

const COMMON_REPLACEMENTS = {
  __MEMORY_KEY__: CONFIG.MEMORY_KEY,
  __LAYA_MIN_MARGIN__: CONFIG.LAYA_MIN_MARGIN,
};

/** Snippet shared by several Code nodes: tolerant JSON extraction from LLM output. */
export const PARSE_JSON = `
function parseJson(raw) {
  if (raw && typeof raw === 'object') return raw;
  let s = String(raw ?? '').replace(/\`\`\`(?:json)?/gi, '').trim();
  const a = s.search(/[\\[{]/);
  const b = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (a < 0 || b <= a) return null;
  s = s.slice(a, b + 1);
  const attempts = [
    (x) => x,
    (x) => x.replace(/,(\\s*[}\\]])/g, '$1'),
    (x) => x.replace(/[\\r\\n]+/g, ' ').replace(/\\\\(?![\\/u"bfnrt\\\\])/g, '\\\\\\\\').replace(/,(\\s*[}\\]])/g, '$1'),
  ];
  for (const fix of attempts) {
    try { return JSON.parse(fix(s)); } catch (e) { /* try the next repair */ }
  }
  return null;
}`;

export const NORM = `
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9\\u0900-\\u097f]+/g, ' ').trim();`;

/* ---------------- parameter builders ---------------- */

export const webhookParams = (path, httpMethod = 'POST') => ({ httpMethod, path, responseMode: 'responseNode', options: {} });

export const respondParams = (responseCode = 200) => ({ respondWith: 'firstIncomingItem', options: { responseCode } });

export const codeParams = (jsCode) => ({ jsCode });

export function ifTrue(expression, id) {
  return {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: uuidFrom('if', id || expression), leftValue: `={{ ${expression} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    looseTypeValidation: true,
    options: {},
  };
}

export function switchOn(expression, values, { fallback = true } = {}) {
  return {
    rules: {
      values: values.map((v) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
          conditions: [{ id: uuidFrom('switch', expression, v), leftValue: `={{ ${expression} }}`, rightValue: v, operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: v,
      })),
    },
    looseTypeValidation: true,
    options: fallback ? { fallbackOutput: 'extra', renameFallbackOutput: 'other' } : {},
  };
}

export function setFields(fields, includeOtherFields = true) {
  return {
    mode: 'manual',
    assignments: { assignments: fields.map(([name, value, type = 'string']) => ({ id: uuidFrom('set', name, String(value)), name, value, type })) },
    includeOtherFields,
    options: {},
  };
}

export const groqParams = (model, maxTokensToSample, temperature) => ({ model, options: { maxTokensToSample, temperature } });
export const geminiParams = (maxOutputTokens, temperature) => ({ modelName: CONFIG.GEMINI_MODEL, options: { maxOutputTokens, temperature } });
export const embedParams = () => ({ modelName: CONFIG.EMBED_MODEL });
export const memoryKey = () => ({ __rl: true, value: CONFIG.MEMORY_KEY, mode: 'id' });

export function agentParams(text, systemMessage, { fallback = true, maxIterations = 5, steps = false } = {}) {
  return {
    promptType: 'define',
    text,
    hasOutputParser: false,
    needsFallback: fallback,
    options: { systemMessage, maxIterations, returnIntermediateSteps: steps, enableStreaming: false },
  };
}

// Parameters only; pass `credentials: CREDS.<key>` on the node itself.
export const httpHeaderAuth = () => ({ authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' });
