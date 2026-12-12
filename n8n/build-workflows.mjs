// Generates the Pariksha n8n workflows into ./workflows and sanity-checks them.
//   node build-workflows.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildRouter } from './src/wf-router.mjs';
import { buildPaper } from './src/wf-paper.mjs';
import { buildQuiz } from './src/wf-quiz.mjs';
import { buildLibrary } from './src/wf-library.mjs';

const TRIGGERS = new Set(['n8n-nodes-base.webhook', 'n8n-nodes-base.formTrigger', 'n8n-nodes-base.n8nTrigger', 'n8n-nodes-base.stickyNote']);
const out = new URL('./workflows/', import.meta.url);
mkdirSync(out, { recursive: true });

let problems = 0;
const fail = (wf, msg) => { problems++; console.error(`  ✗ ${wf}: ${msg}`); };

for (const build of [buildRouter, buildPaper, buildQuiz, buildLibrary]) {
  const wf = build().toJSON();
  const names = new Set(wf.nodes.map((n) => n.name));
  const targeted = new Set();
  for (const [from, byType] of Object.entries(wf.connections)) {
    if (!names.has(from)) fail(wf.name, `connection from unknown node "${from}"`);
    for (const outs of Object.values(byType)) for (const branch of outs) for (const c of branch) {
      if (!names.has(c.node)) fail(wf.name, `connection to unknown node "${c.node}"`);
      targeted.add(c.node);
    }
  }
  for (const n of wf.nodes) {
    if (!TRIGGERS.has(n.type) && !targeted.has(n.name) && !wf.connections[n.name]) fail(wf.name, `node "${n.name}" is not connected`);
    if (n.type === 'n8n-nodes-base.code') {
      try {
        // Code nodes run inside an async function, so top-level await/return are allowed.
        new (Object.getPrototypeOf(async function () {}).constructor)('$', '$input', '$json', '$env', n.parameters.jsCode);
      } catch (err) {
        fail(wf.name, `Code node "${n.name}" does not compile: ${err.message}`);
      }
    }
  }
  const file = new URL(`${wf.id}.json`, out);
  writeFileSync(file, `${JSON.stringify(wf, null, 2)}\n`);
  console.log(`✓ ${wf.name} — ${wf.nodes.length} nodes → workflows/${wf.id}.json`);
}

if (problems) {
  console.error(`\n${problems} problem(s) found.`);
  process.exit(1);
}
