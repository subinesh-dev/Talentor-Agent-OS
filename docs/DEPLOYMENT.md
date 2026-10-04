# Vercel frontend and persistent backend

The Vercel site contains the dashboard and a small HTTP proxy. It does not run the SQL worker, store resumes or own the operational database. The backend must run continuously with persistent storage. A frontend deployment cannot expose your Windows localhost to the internet.

## Backend

Use Node 22+, run `npm ci`, `npm run build:api`, then `npm start` from the repository root. Configure `HOST=0.0.0.0`, the hosting platform's `PORT`, `DATABASE_MODE=postgres`, `DATABASE_URL`, `APP_ORIGIN=https://talentor-agent-os.vercel.app`, `COOKIE_SECURE=true`, `AI_PROVIDER=disabled`, and `WORKER_ENABLED=true`. The worker can run inside the backend; do not add a second process in embedded mode. Mount a private persistent volume at `DATA_DIR` for setup tokens and resumes. PostgreSQL must be persistent and private. A future private object storage adapter can replace this volume.

Require HTTPS. Verify `<backend origin>/api/health` returns JSON `{"ok":true}`. Do not run the persistent backend inside Vercel Functions or use their temporary filesystem as resume storage. Configure proxy trust only after reviewing the host's trusted network; do not blindly trust client forwarding headers.

## Vercel

1. Use repository Root Directory `./` so `api/proxy.ts` is included. Root `vercel.json` builds `apps/web` and routes `/api/*` before the SPA fallback.
2. Set server-side `TALENTOR_BACKEND_ORIGIN=https://YOUR-BACKEND-HOST` (origin only, no `/api`, no credentials).
3. Remove `VITE_API_URL` and `VITE_API_BASE_URL`. The frontend uses `/api` on the same domain, including downloads. Keep all database and Gemini credentials exclusively on the backend.
4. Redeploy the changed code. Check `/api/health` and `/api/setup` on the Vercel domain return JSON. If no backend is configured the proxy returns a clear 503 JSON error.
5. Set up the hosted database's administrator using its private one-time token. Your local account and data do not automatically exist in a separate hosted database. No local database or credentials are imported by this project.
6. Sign in, refresh, create a non-confidential test record, export CSV, and verify approval enforcement. Resume uploads are capped at 3 MB to fit the Vercel Function request limit; proxy responses are capped at 4 MB. Larger legacy resumes/exports require a future streaming external rewrite or private backend download strategy.

Session cookies remain HTTP-only, Secure in production and SameSite=Strict. The proxy preserves Origin so the backend checks `APP_ORIGIN`; do not disable CSRF protection or add wildcard credentialed CORS. The proxy never retries a write with an uncertain outcome.

## Public job sources

Recruitment → Public job sources → select Greenhouse, Lever (global boards), or Ashby. Enter the identifier from the employer's public career page and its published company name. Import is manual, limited to 100 postings in one request, with Singapore-only locations and source URL deduplication. Ashby unlisted postings are excluded. A board identifier is not a global vacancy search. Contacts are not invented; the posting company remains unverified until reviewed. No AI calls or paid services are used.

Official references: [Vercel routing](https://vercel.com/docs/routing/rewrites), [Function limits](https://vercel.com/docs/functions/limitations), [Lever](https://github.com/lever/postings-api), [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api), [Greenhouse](https://developers.greenhouse.io/job-board.html).

## Verification

`npm run typecheck`, `npm test`, `npm run build`, `npm run test:ui`. Backend tests use isolated in-memory databases. Browser tests use explicitly synthetic browser-only fixtures and do not mutate operational records.

## Alternative: API hosted in the same Vercel project

The code also supports a Vercel API mode. Set `TALENTOR_HOSTED_API=true`, `DATABASE_MODE=postgres`, a private `DATABASE_URL` from a durable PostgreSQL service, `RESUME_STORAGE=postgres`, `COOKIE_SECURE=true`, `APP_ORIGIN=https://talentor-agent-os.vercel.app`, `WORKER_ENABLED=false`, `AI_PROVIDER=disabled` and a random private `SETUP_TOKEN` of at least 32 characters. Leave `TALENTOR_BACKEND_ORIGIN` unset. All these are server-side settings. This mode uses migration 006 to keep small resumes private in PostgreSQL rather than Vercel's temporary filesystem. It is suitable for initial small-volume intake; migrate to private object storage when volume increases.

Vercel includes migration SQL with the function. Cold starts initialize the API and perform guarded migrations; no demo records or local database are imported. Setup uses the private environment token, protected by the existing one-admin initialization transaction. Remove the token after setup. This mode has no model heartbeat or background timer.

**A continuously running worker is still required for automated task execution.** Run `npm run worker` on a persistent Node host with the same PostgreSQL connection and configuration. Until then the dashboard explicitly shows a worker connection requirement; tasks remain stored in the queue. Do not claim full agent execution on a frontend-only or request-only deployment. The Vercel API route cannot satisfy the original restart-safe background requirement by leaving a timer running after a response. No accounts, billing or live deployments are created by these code changes.
