# Vercel frontend and persistent backend

By default, the Vercel site contains the dashboard and a small HTTP proxy; the persistent API, worker, resume storage and operational database run separately. An optional Vercel setup uses Functions for HTTP requests and a Vercel Daemon for the continuous worker. A frontend deployment cannot expose your Windows localhost to the internet.

## Backend

Use Node 22+, run `npm ci`, `npm run build:api`, then `npm start` from the repository root. Configure `HOST=0.0.0.0`, the hosting platform's `PORT`, `DATABASE_MODE=postgres`, `DATABASE_URL`, `APP_ORIGIN=https://talentor-agent-os.vercel.app`, `COOKIE_SECURE=true`, `AI_PROVIDER=disabled`, and `WORKER_ENABLED=true`. The worker can run inside the backend; do not add a second process in embedded mode. Mount a private persistent volume at `DATA_DIR` for setup tokens and resumes. PostgreSQL must be persistent and private. A future private object storage adapter can replace this volume.

Require HTTPS. Verify `<backend origin>/api/health` returns JSON `{"ok":true}`. Do not run the persistent backend inside Vercel Functions or use their temporary filesystem as resume storage. The optional Daemon is a separate long-running container, not a Function. Configure proxy trust only after reviewing the host's trusted network; do not blindly trust client forwarding headers.

## Vercel

1. Use repository Root Directory `./` so `api/proxy.ts` is included. Root `vercel.json` builds `apps/web` and routes `/api/*` before the SPA fallback.
2. Set `TALENTOR_BACKEND_MODE=instabox` or `TALENTOR_BACKEND_MODE=vercel` in the Production environment. The selector controls API routing; it overrides the older `TALENTOR_HOSTED_API` switch. Keep `TALENTOR_BACKEND_ORIGIN=https://YOUR-BACKEND-HOST` (origin only, no `/api`, no credentials) and `TALENTOR_BACKEND_PROXY_TOKEN` configured for Instabox mode.
3. Remove `VITE_API_URL` and `VITE_API_BASE_URL`. The frontend uses `/api` on the same domain, including downloads. Keep all database and Gemini credentials exclusively on the backend.
4. For Vercel mode, also configure the private PostgreSQL and hosted API settings below, and keep `TALENTOR_BACKEND_PROXY_TOKEN` available to the Daemon. Redeploy after changing the selector. Check `/api/health` and `/api/setup` on the Vercel domain return JSON. If the selected backend is not configured, the proxy returns a clear 503 JSON error.
5. Set up the hosted database's administrator using its private one-time token. Your local account and data do not automatically exist in a separate hosted database. No local database or credentials are imported by this project.
6. Sign in, refresh, create a non-confidential test record, export CSV, and verify approval enforcement. Resume uploads are capped at 3 MB to fit the Vercel Function request limit; proxy responses are capped at 4 MB. Larger legacy resumes/exports require a future streaming external rewrite or private backend download strategy.

Session cookies remain HTTP-only, Secure in production and SameSite=Strict. The proxy preserves Origin so the backend checks `APP_ORIGIN`; do not disable CSRF protection or add wildcard credentialed CORS. The proxy never retries a write with an uncertain outcome.

## No-subscription Vercel and Instabox runtime

Keep Vercel as the frontend and same-origin API proxy. Run the normal Talentor Express API and persistent SQL worker on Instabox, using one private PostgreSQL database. Set `TALENTOR_PERSISTENT_BACKEND=true` on Instabox; this mode rejects Vercel Functions, requires PostgreSQL, requires a shared proxy token, and invokes compiled LangGraph workflows in-process. It does not start LangSmith Agent Server or call a managed `/runs/wait` endpoint. LangSmith API keys and tracing are optional.

On Instabox, configure `HOST=0.0.0.0`, `TALENTOR_PERSISTENT_BACKEND=true`, `TALENTOR_BACKEND_PROXY_TOKEN` (random secret, at least 32 characters), `DATABASE_MODE=postgres`, `DATABASE_URL`, `APP_ORIGIN=https://talentor-agent-os.vercel.app`, `COOKIE_SECURE=true`, `VERCEL_ENV=production`, and the required provider credentials (`GEMINI_API_KEY`, and Mindcase credentials only if paid search is intentionally enabled). Set a private `SETUP_TOKEN` if first-run setup is still required. Leave `TALENTOR_AGENT_SERVER` unset/false and do not set `DISCOVERY_EXECUTION=langsmith` for this runtime.

Run `npm start` and `npm run worker` as separate supervised, always-on processes on Instabox. In persistent mode the API process automatically leaves background work to the dedicated worker; set `WORKER_ENABLED=false` explicitly on the API process and leave it true or unset on the worker process. The persistent worker runs the compiled coordinator graph directly (discovery checks every 30 seconds; maintenance checks every 60 seconds) alongside the durable SQL task queue. Both processes use the same database and provider configuration; external providers are contacted only when configured work is due. The API requires the proxy token on every `/api/*` request; Vercel adds it server-side and never exposes it to the browser. Do not enable Vercel Queue for the same discovery work.

For Instabox mode, set `TALENTOR_BACKEND_MODE=instabox` in Vercel Production, configure `TALENTOR_BACKEND_ORIGIN` and the matching `TALENTOR_BACKEND_PROXY_TOKEN`, then redeploy. Keep the token out of URLs and logs. On Instabox, keep `WORKER_ENABLED=true` or unset for the worker process. Verify `/api/health`, login, a bounded discovery run, and one background task.

The graph definitions in `langgraph.production.json` are optional Agent Server entrypoints; the persistent Instabox runtime does not need that server or a LangSmith deployment license. Talentor invokes those compiled graphs in-process from the API and worker. Keep the service supervised and PostgreSQL persistent; do not use `langgraph dev` for production.

## Public job sources

Recruitment → Public job sources → select Greenhouse, Lever (global boards), or Ashby. Enter the identifier from the employer's public career page and its published company name. Import is manual, limited to 100 postings in one request, with Singapore-only locations and source URL deduplication. Ashby unlisted postings are excluded. A board identifier is not a global vacancy search. Contacts are not invented; the posting company remains unverified until reviewed. No AI calls or paid services are used.

Official references: [Vercel routing](https://vercel.com/docs/routing/rewrites), [Function limits](https://vercel.com/docs/functions/limitations), [Lever](https://github.com/lever/postings-api), [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api), [Greenhouse](https://developers.greenhouse.io/job-board.html).

## Verification

`npm run typecheck`, `npm test`, `npm run build`, `npm run test:ui`. Backend tests use isolated in-memory databases. Browser tests use explicitly synthetic browser-only fixtures and do not mutate operational records.

## Alternative: API hosted in the same Vercel project

The code also supports a Vercel API mode. Set `TALENTOR_BACKEND_MODE=vercel`, `DATABASE_MODE=postgres`, a private `DATABASE_URL` from a durable PostgreSQL service, `RESUME_STORAGE=postgres`, `COOKIE_SECURE=true`, `APP_ORIGIN=https://talentor-agent-os.vercel.app`, `WORKER_ENABLED=false`, `AI_PROVIDER=disabled` and a random private `SETUP_TOKEN` of at least 32 characters. All these are server-side settings. This mode uses migration 006 to keep small resumes private in PostgreSQL rather than Vercel's temporary filesystem. It is suitable for initial small-volume intake; migrate to private object storage when volume increases.

Vercel includes migration SQL with the function. Cold starts initialize the API and perform guarded migrations; no demo records or local database are imported. Setup uses the private environment token, protected by the existing one-admin initialization transaction. Remove the token after setup. This mode has no model heartbeat or background timer.

### Run the worker as a Vercel Daemon

The root `vercel.json` declares one `talentor-worker` Daemon in `iad1`. Vercel builds it from `vercel/daemon/Dockerfile`; it runs `apps/api/dist/worker-main.js` with Daemon-only overrides for `TALENTOR_PERSISTENT_BACKEND`, `TALENTOR_VERCEL_DAEMON_RUNTIME` and `WORKER_ENABLED`. The health probe is served on the container's private port 1234. Daemons do not receive website HTTP traffic, so Functions remain the API and the Daemon only runs background work. Daemons are currently production-only; they do not run in preview deployments.

Both backends can be kept configured, then selected with `TALENTOR_BACKEND_MODE` in Vercel Production. Set the value to `vercel` to send website API requests to Vercel Functions; set it to `instabox` to send them to the Instabox API. Redeploy after each change. The selector takes precedence over legacy `TALENTOR_HOSTED_API`; leave the old variable unset to avoid confusion.

Keep `DATABASE_MODE=postgres`, the same private `DATABASE_URL`, `RESUME_STORAGE=postgres`, `APP_ORIGIN`, `COOKIE_SECURE=true`, `TALENTOR_BACKEND_PROXY_TOKEN`, and required provider credentials configured in Vercel. Keep `WORKER_ENABLED=false` and, if desired, `AI_PROVIDER=disabled` for Functions. To enable model-backed work only in the Daemon, set `TALENTOR_DAEMON_AI_PROVIDER=gemini` and provide `GEMINI_API_KEY`; the Daemon command applies that provider override inside its container. Other required server-side provider credentials are also available to the Daemon. Do **not** set `TALENTOR_PERSISTENT_BACKEND` or `TALENTOR_VERCEL_DAEMON_RUNTIME` project-wide; the Daemon command sets those in its own container.

**Switch the worker along with the API.** To move from Instabox to Vercel, first set `WORKER_ENABLED=false` for the Instabox worker process and restart it, then set the Vercel selector to `vercel` and redeploy; the Vercel Daemon enables its worker from the selector. To move back, set the Vercel selector to `instabox` and redeploy, then enable/restart the Instabox worker. This order avoids two active pollers; there may be a short pause while switching. The Daemon can remain deployed in Instabox mode, but disables its polling loops and keeps its health probe responsive.

## Supabase connection checklist

Use a dedicated Supabase database/project for this OS. In Supabase click Connect, select Transaction pooler for Vercel, copy the PostgreSQL URI and supply the database password (percent-encode reserved characters). Store it privately in Vercel as DATABASE_URL. SUPABASE_URL and publishable/API keys are HTTP API credentials and cannot replace the SQL connection string used by this backend. Keep TLS enabled using the connection options supplied by Supabase.

Set `TALENTOR_BACKEND_MODE=vercel` and `DATABASE_MODE=postgres` in the Production environment, then redeploy. An integration connection alone does not set the application's mode. Do not put the frontend address into `TALENTOR_BACKEND_ORIGIN`.

Migration 007 enables RLS and revokes public, anon and authenticated table access for this OS's named operational tables. The backend connects as the trusted table owner; recruiters and clients use the existing authenticated API. No public Data API policies are added, including for resumes and credentials. Migration runs on API initialization after deployment; adding the local file alone does not secure an already deployed database.

Official guide: https://supabase.com/docs/guides/database/connecting-to-postgres


## Scheduled Singapore discovery

Migration 008 adds a private SQL schedule, monitored employer boards and a separate discovery review inbox. It starts OFF; when no boards exist, startup configures the verified Adyen, Stripe and Airwallex public boards. Internal recruiters configure Greenhouse, Lever or Ashby boards under Job Discovery → Singapore job discovery → Sources and coverage, then turn discovery ON. Set 15–1440 minutes per board. The worker polls due schedules every 15 seconds, fetching one board at a time; each board scan examines at most 5,000 posts and stages at most 500 Singapore results and stages only explicit Singapore locations. Configure up to 50 employer boards. This is limited public-board coverage across categories, not a nationwide crawl. LinkedIn/Indeed/JobStreet/MyCareersFuture require an authorised API/feed integration and remain unavailable. No model calls are used for scheduled collection, no paid provider fallback, and source content never becomes tool instructions.

The SQL queue persists enabled state, due times, a 120-second fenced claim and proposals across restarts. Source failures retry after 2 then 4 minutes; after three failures the normal scan cadence applies. Pausing stops new claims and discards results from an in-flight scan before staging. Rejected proposals remain deduplicated on future scans. Approval is an authenticated, atomic backend transaction; the original source URL cannot change. Only approval creates Recruitment job/client records. Contact verification, vacancy confirmation and service agreement remain separate steps; no communications are sent by discovery. The latest 100 pending proposals are displayed; reviewing them reveals older pending items.

**Hosting:** Vercel request functions do not run this continuous polling worker. Run `npm run worker` on an authorised persistent host (or locally while developing), with DATABASE_MODE=postgres and the same private DATABASE_URL as the API. Keep exactly one worker deployment for normal throughput; fenced leases protect overlap/restart claims. Local `npm run dev` also starts the worker unless WORKER_ENABLED=false. For a separate worker set WORKER_ENABLED=false on the persistent API process, but leave it unset on the worker. The dashboard reports a recent worker heartbeat from SQL without AI calls. Browser polling only refreshes status and never executes scans. Turning ON with an offline worker does not run jobs. This feature requires an always-running host before it can collect around the clock; no new hosting, billing, cron or deployment was enabled by these changes.

## Job description PDF intake

Set `TALENTOR_JOB_DRIVE_FOLDER_ID` to a dedicated Drive folder. Give a Google
service account viewer access to the folder and set its JSON as the sensitive,
server-only `TALENTOR_JOB_DRIVE_SERVICE_ACCOUNT_JSON` variable. Alternatively,
configure `TALENTOR_JOB_DRIVE_OAUTH_JSON` with offline Drive read-only consent.
Use Vercel's Production environment for the live folder and redeploy after
changing its configuration. The existing authenticated discovery cron checks
the folder each minute and resumes pagination across runs.

New PDFs create reviewable Leads with a Google Drive source link. Identical
files are deduplicated, recruiter edits are preserved, and image-only documents
require manual review. The scan uses no Mindcase calls.
