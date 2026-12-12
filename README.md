# Pariksha

**Exam papers, doubt-solving and practice for CBSE Classes 9–10, generated from the NCERT textbook PDFs you upload.**

Pariksha turns textbook chapters into CBSE-pattern question papers with answer keys, answers student doubts from the book with page citations, and runs adaptive MCQ practice. Requests can be typed in English, Hindi or Hinglish.

- **Website:** https://pariksha-liart.vercel.app. The site is always up; the AI backend runs on demand, and the header pill shows whether it's online.
- **Backend:** 4 n8n workflows (156 nodes, 11 webhook APIs) plus **Laya**, a fine-tuned multilingual intent classifier.

> Pariksha grew out of a Telegram bot ("AI Question Paper and Answer Key Generator", 2025). The website replaced the Telegram front end, and the single workflow became four.

## What it does

**For teachers**
- Describe the paper in one sentence ("Class 10 science, chapters 11 and 12, 40 marks, 90 minutes"); the request is parsed into a form you can adjust.
- Exact CBSE 2024-25 section blueprint scaled to any total, so the marks always add up. Difficulty mix presets, case-based questions, and optional online research of the official board pattern.
- Printable **question paper + answer key PDFs** with marking points. Regenerate a single question, edit and re-render, and keep a history of saved papers. Questions from papers made in the last 30 days are avoided.

**For students**
- **Doubt chat** that answers from the uploaded textbooks (RAG) and cites chapter and page, or says plainly when something is *not in your books*.
- **Adaptive practice:** an Elo-style rating per chapter picks the difficulty mix. After each quiz, a weak-topic report labels topics WEAK, REVISE or STRONG.

## How it fits together

```
Browser ──► Vercel: static pages + /api/n8n?op=…  (one proxy function, 300 s limit)
                         │  N8N_WEBHOOK_BASE = https://<ngrok>/webhook
                         ▼
                 ngrok ──► n8n (localhost:5678)
                            ├─ Intent router (Laya) + RAG doubt agent        /pariksha/chat, /understand, /health
                            │     rules ─► Laya (local, fine-tuned) ─► LLM Text Classifier (gpt-oss-20b) if Laya is unsure
                            │     doubt ─► AI Agent + vector-store tool (Gemini 2.5 Flash, Groq fallback)
                            ├─ Paper generator                               /pariksha/paper, /regenerate, /render
                            │     RAG passages ─► Serper + Jina board pattern ─► gpt-oss-120b ─► JSON fixer
                            │     ─► MCQ checker (second model) ─► HTML ─► HTML-to-PDF node
                            ├─ Practice quiz                                 /pariksha/quiz
                            └─ PDF library → RAG                             /pariksha/upload, /library, /library/delete, /reindex
                                  pages ─► 1200-char chunks ─► Gemini embeddings ─► vector store "pariksha_textbooks"
                                  re-indexed from rag-library/ every time n8n starts
```

### Engineering notes
- **Every LLM step has a fallback model**: Groq `gpt-oss-120b`/`gpt-oss-20b` and Google `gemini-2.5-flash` back each other up.
- **Output you can trust:** model JSON is parsed tolerantly, then repaired by a dedicated fixer agent if needed. A second model acting as a "strict CBSE moderator" checks that every MCQ has exactly one correct answer and fixes the ones that don't.
- **Token budgeting:** retrieval is capped per chapter (6 passages, 10K characters) so a full paper prompt stays under Groq's free-tier limit of 8K input tokens per minute.
- **Workflows as code:** the n8n workflows are generated from JavaScript in `n8n/src/`. `build-workflows.mjs` validates every connection, flags orphan nodes and compiles every Code node before writing the JSON. Node IDs are hashed from names, so re-importing updates in place.
- **Textbook-accurate citations:** the browser extracts PDF text with pdf.js and detects the printed NCERT page number of PDF page 1 by voting, so "page 187" means page 187 of the book.
- **Safe rendering:** model output goes into the page as text through a small DOM builder that never parses HTML. The printable paper HTML escapes every field. Vercel sends `nosniff`, `X-Frame-Options` and `Referrer-Policy` headers.

## Laya intent classifier

A three-layer router decides what each message is (paper request, practice quiz, doubt, greeting/help, or out of scope):

1. **Rules** catch greetings, empty messages and keyboard mash.
2. **Laya**: Laya's multilingual checkpoint (mmBERT-base encoder; ConvAI Innovations, Apache-2.0), fine-tuned on 543 templated English / Hindi / Hinglish messages (`laya/make_dataset.py`).
3. **LLM fallback**: the n8n Text Classifier on `gpt-oss-20b`, used only when Laya's top-1 vs top-2 probability margin is below **0.7** or Laya is offline.

| Held-out set (65 hand-written messages) | Before fine-tuning | After |
|---|---|---|
| Accuracy | 47.7% | **96.9%** |
| Expected calibration error | 0.254 | 0.068 |
| Brier score | 0.681 | 0.059 |

It takes about 100 ms per message on CPU. Every reply records which layer decided (`rules`, `laya`, `llm`).

## Tech stack

- **Automation / AI:** n8n 1.121 (LangChain nodes: AI Agent, Text Classifier, vector store, embeddings, window memory), Groq (gpt-oss-120b, gpt-oss-20b), Google Gemini (2.5 Flash, gemini-embedding-001), Serper, Jina Reader
- **Classifier:** Laya (PyTorch, Transformers, FastAPI server), Python 3.10
- **Web:** vanilla HTML/CSS/ES modules with no build step, pdf.js 4.10, MathJax 3, Vercel Functions
- **Infra:** ngrok tunnel to a local n8n; one-command startup script

## Run it locally

Requirements: Node 22, n8n 1.121 (`npm i -g n8n`), the `n8n-nodes-html-to-pdf-free` community node, ngrok, and Groq + Gemini credentials in n8n. Serper and Jina are optional and enable online board-pattern research. For the classifier, create a Python 3.10 venv with `laya` installed in `%USERPROFILE%\pariksha-laya` (or set `LAYA_HOME`).

```powershell
node n8n/build-workflows.mjs   # generate + validate the workflow JSON
node n8n/install.mjs           # with n8n stopped: back up the n8n DB, import + activate the workflows
laya\train.ps1                 # optional: fine-tune the classifier (~20 min on CPU)

.\start-pariksha.ps1              # Laya (own window) + ngrok + n8n
.\start-pariksha.ps1 -SyncVercel  # same, and points the website at the new ngrok URL + redeploys
```

`start-pariksha.ps1` sets `PARIKSHA_LIB_DIR` to `rag-library/`, which is where the PDF library workflow stores page text and indexing status. ngrok is found via `NGROK_EXE`, then `PATH`. Then upload chapter PDFs on the Upload page; NCERT file names such as `jesc111.pdf` are decoded into class, subject and chapter automatically.

## Repository layout

| Path | What |
|---|---|
| `web/` | The website (no build step). `api/n8n.js` is the only server code: a Vercel Function that proxies 11 operations to n8n. |
| `n8n/src/` | Workflow sources and the 8 system prompts. `build-workflows.mjs` writes `n8n/workflows/*.json`; `install.mjs` imports and activates them. |
| `laya/` | Intent dataset generator, training and serve scripts. |
| `rag-library/` | Uploaded textbook text (`docs/`) and indexing status (`status/`). Not committed; the vector store is rebuilt from here on start. |

## API contract

All responses are JSON with `ok: true|false` (and `error` when false). The website calls `/api/n8n?op=<op>`.

| op | Method | Request | Response (main fields) |
|---|---|---|---|
| `health` | GET | – | `{ n8n, laya: { status, loaded } }` |
| `understand` | POST | `{ message, role: "teacher", sessionId }` | `{ intent, classifier: { by, laya }, fields: { class, subject, chapters[{no,name,book}], topics, marks, difficulty, time, question_count, language, title }, missing[], message }` |
| `chat` | POST | `{ message, role: "student", class, subject, sessionId }` | doubt: `{ intent: "doubt", status: "answered"\|"not_in_books", answer (markdown), sources[{ doc_id, chapter, page, section, excerpt }], follow_ups[], closest_chapter }`; other intents: `{ intent, fields }` or `{ intent, message }` |
| `paper` | POST | `{ class, subject, chapters[], topics, marks, time, difficulty, mix{easy,medium,hard}, options{cbse_pattern, case_based, research_online}, title, request, language, avoid[] }` | `{ paper{ exam_meta, sections[{ name, title, questions[] }] }, files{ paper{filename, base64}, key{…} } \| null, html (fallback), stats{ marks_target, marks_total, questions, from_book, passages, docs, pattern_source, mcq_checked, mcq_fixed, ms }, warnings[] }` |
| `regenerate` | POST | `{ settings, section{name,title}, question, avoid[] }` | `{ question }` |
| `render` | POST | `{ paper }` | `{ files }` |
| `quiz` | POST | `{ class, subject, chapter{no,name,book}, topic, count, level }` | `{ title, questions[{ q, options[4], answer (0-3), explanation, difficulty, topic, page, from_book }] }` |
| `upload` | POST | `{ doc{ filename, title, class, subject, chapter_no, chapter_name, book, book_type, num_pages }, pages[{ page, pdf_page, text }] }` | `202 { docs[{ doc_id, pages, status: "indexing" }] }` |
| `library` | GET | – | `{ docs[{ doc_id, title, class, subject, chapter_no, chapter_name, pages, status, chunks }], totals, form_url }` |
| `library-delete` | POST | `{ doc_id }` | `{ deleted, status: "reindexing" }` |
| `reindex` | POST | `{}` | `202 { status: "reindexing" }` |

Question objects: `{ no, type (mcq|assertion_reason|very_short|short|long|case_study), text, options[], correct_option, marks, difficulty, chapter, topic, from_book, source{ page, doc_id }, solution, marking_points[], sub_questions[] }`.

## Known limits of this prototype

- **Groq free tier:** gpt-oss models allow 8,000 input tokens per minute. The paper prompt is capped to stay under it, and the multi-step doubt agent therefore runs on Gemini first. Back-to-back papers within a minute can be throttled and fall back to Gemini.
- **Vector store** is n8n's in-memory store, rebuilt from `rag-library/` on every start (a few seconds per chapter of embedding calls).
- **Scanned PDFs** have no text layer and are rejected; OCR them first.
- **No sign-in:** anyone with the link can use the API quota while the backend is running.

## Team

- **[Ranveer Awasthi](https://github.com/ranveerawasth)**: n8n workflows and LLM pipeline (paper generator, doubt agent, practice quiz, intent router), Laya intent classifier, website and Vercel deployment
- **[Sarthak Jain](https://github.com/codeShinobi-sarthak)**: RAG / PDF library (ingestion, chunking, embeddings and the vector store)

---

Prototype. Not affiliated with NCERT or CBSE. Textbook content belongs to NCERT and is not included in this repository.
