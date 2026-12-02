# Talentor Agent OS

An independent recruitment workspace for Singapore across all industries and job categories. Built with React + Vite, TypeScript + Express, PostgreSQL migrations and a persistent SQL worker.

## Architecture

- **`apps/web`**: React 19 + Vite single-page application with responsive glass design system.
- **`apps/api`**: Node.js + Express backend with PostgreSQL (or embedded PGlite), automated SQL migrations, and background worker queue.

---

## Local Development

Node.js 22+ and npm are required.

```powershell
# 1. Environment configuration
Copy-Item .env.example .env

# 2. Install dependencies
npm.cmd install

# 3. Start development servers (frontend + backend)
npm.cmd run dev
```

- **Frontend**: http://127.0.0.1:5173
- **Backend API**: http://127.0.0.1:4100/api

On first start, set up your administrator account in the dashboard using the one-time token generated in `.data/setup-token.txt`.

### Available Scripts

- `npm run dev` - Run both API and Web concurrently in development mode.
- `npm run build` - Build both API and Web packages.
- `npm run build:web` - Build the Vite web application bundle.
- `npm run build:api` - Compile the Express TypeScript backend.
- `npm run typecheck` - Run TypeScript typechecks across all workspaces.
- `npm run worker` - Run the background queue worker.

---

## Hosted setup

The default production setup serves the frontend and same-origin API proxy from Vercel, with the persistent API and SQL worker on Instabox. An alternative runs the API on Vercel Functions and the SQL worker as a Vercel Daemon, using the same private PostgreSQL database; Instabox can remain running during a trial. LangSmith Agent Server hosting is optional and not required for compiled graph execution. See the [Deployment guide](docs/DEPLOYMENT.md) for the switch and its requirements. Your local account and records are not automatically copied to a hosted database.

## Recruitment workflow

Recruitment includes a public source dropdown for Greenhouse, Lever and Ashby. Imports preserve links, validate Singapore locations and deduplicate. Search Mandates connects client briefs, sourcing, human assessments and restricted client review. See [Search guide](docs/SEARCH_GUIDE.md) and [Sheets guide](docs/GOOGLE_SHEETS.md).

## Checks

Run `npm test`, `npm run typecheck`, `npm run build`, and `npm run test:ui`. Browser tests need Playwright Chromium: `npx playwright install chromium`. All test data is isolated and synthetic.

## Git Setup

To push to Git:

```powershell
git add .
git commit -m "chore: prepare workspace for git push and vercel deployment"
git branch -M main
git remote add origin <YOUR_GITHUB_REPO_URL>
git push -u origin main
```


Automatic discovery: see [the discovery guide](docs/DISCOVERY.md) for the toggle, scheduled board scans, review approvals and always-running worker requirements.

### Development Google Sheets job mirror

Enable the Google Sheets API in the service account's Google Cloud project. Share
the Talentor workbook with the service account email as an **Editor**. Save its
JSON key somewhere private and outside Git. In the local project .env set
GOOGLE_SHEETS_ID to the workbook ID, GOOGLE_SERVICE_ACCOUNT_FILE to the local
JSON file path, and TALENTOR_DEV_SHEETS_SYNC=true. Restart npm run dev.

Connections → Google Sheets shows the last sync or an error. Talentor writes
job metadata to its managed Results, Review, and Confirmed tabs, checks for
changes roughly every 15 seconds, and retries failures with backoff. It will
refuse to overwrite a pre-existing unmanaged tab with one of those names.
The Jobs data-entry tab and manual workbook import are separate. Edits made
inside the three mirror tabs do not update Talentor and may be overwritten.
The worker is available only through the local development command.

### Development LangSmith Job Discovery

Deploy `langgraph.json` as a development Agent Server. Set `GEMINI_API_KEY`, `MINDCASE_API_KEY`, and `MINDCASE_JOB_SEARCH_ENABLED=true` in its environment. Set `DISCOVERY_GEMINI_MODEL` on the Agent Server to use a specific Gemini model. Keep resume storage and candidate records outside the Agent Server.

In the Talentor root `.env`, set `DISCOVERY_EXECUTION=langsmith`, `DISCOVERY_LANGSMITH_URL` to the Agent Server HTTPS origin, and `LANGSMITH_API_KEY` to a key that can invoke the server. Start `npm run dev`. Only local dev uses this execution setting. Talentor keeps the authenticated job queue and Results database while the Agent Server calls Gemini and Mindcase.

### Development resume index

Talent → Resumes shows the local index status. Set
TALENTOR_DEV_RESUME_INDEX=true in .env, then start npm run dev.
Run npm run talent:sample -w @talentor/api to download a 100-PDF test batch plus two reserve
PDFs from https://github.com/jijunhao/SyntheticResumeData at the pinned
revision. The original Apache-2.0 license downloads with the sample.
The worker automatically indexes PDFs from .data/talent/inbox. Only use
synthetic or explicitly authorized test documents in this dev library.

PDFs, extracted page chunks, model cache and the private pgvector/PGlite
database are stored under the ignored .data/talent directory. The model
downloads once, then runs locally. No resume is sent to Gemini or to an
embedding service. The pipeline supports PDFs with a text layer up to 3 MB
and 15 pages. It reports unreadable files and does not run OCR. The dev
library is stored separately from recruitment records. Talent shows the
indexed documents, and Suggested matches searches them for confirmed jobs.

For dev Drive intake, also set `TALENTOR_DEV_DRIVE_RESUMES=true`. The local
LangGraph intake agent reads `.data/talent/drive/manifest.ndjson`, one
`{id,name,mimeType,bytes}` object per shared Drive file, and downloads a
bounded batch each cycle. Refresh the manifest from the same folder to pick up
new files. For a separate folder, set TALENTOR_DEV_DRIVE_FOLDER_ID and place the manifest in
.data/talent/drive-sources/<folder-id>/files/manifest.ndjson. Each configured
folder has its own vector index. The legacy Drive index remains in
.data/talent/drive-vectors-v1.
LangSmith receives aggregate counts and timing for intake and confirmed-job
matching. Résumé files, extracted text, embeddings, candidate details and match
evidence stay in Talentor. In dev, opening a confirmed vacancy in Job posts
runs the local template-drafting graph and sends a status and timing trace.
Drafts remain in the review workflow.
