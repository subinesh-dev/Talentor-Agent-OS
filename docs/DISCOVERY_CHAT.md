# Job Discovery assistant

Job Discovery now uses a conversation instead of provider selectors. Type “Find 10 accounting jobs in Singapore”, “Find 5 marketing jobs using JSearch”, or “Use Mindcase to find sales jobs around Jurong, Singapore”. Enter sends; Shift+Enter adds a line. Follow-up messages inherit the previous search plan. Counts are maxima across the whole plan; duplicate and ineligible listings can reduce the number saved. Returned jobs go to Discovered jobs for recruiter review. Chat never confirms a vacancy, sends an email or runs contact enrichment.

## Configuration

`GEMINI_API_KEY` is required server-side. `DISCOVERY_GEMINI_MODEL` optionally overrides `GEMINI_MODEL` for planning; the default follows the existing model configuration. The planner uses one structured-output request per search, with at most two attempts after process recovery. It has no general-purpose tools, code execution or access to candidate records. Public job text is never fed back into the planner as instructions. Resumes, contact details and credentials are rejected in the chat input.

The backend exposes ready providers from configured environment variables. Mindcase additionally requires `MINDCASE_JOB_SEARCH_ENABLED=true`. Enrich Layer is no longer an active provider. Mantiks supports the requested count up to `MANTIKS_MAX_DETAILS_PER_SCAN` (maximum 50), with a total plan limit of 50 jobs. Each Mantiks job-detail request can consume a credit; contact discovery, email reveal and phone reveal are separate operations and are not automatically called by the discovery chat. Preview samples and unavailable/duplicate results may produce fewer jobs. Gemini cannot enable a disabled provider, change credentials, increase backend limits, choose arbitrary URLs, or trigger a paid fallback. Singapore is the supported operational location. Unsupported countries or constraints request clarification instead of silently changing the search.

## Execution and recovery

`POST /api/discovery/chat` accepts `{message,clientKey,parentId?}` and returns a saved run ID with HTTP 202. The idempotency key prevents repeat submissions from creating a second run. Each recruiter has at most one active search. `GET /api/discovery/chat` restores the recruiter's history and provider readiness; `GET /api/discovery/chat/:id/events` returns only that recruiter's log; `POST /api/discovery/chat/:id/cancel` stops further work. Requests already sent may still be billed even if the search is stopped.

Migration 017 adds durable chat runs, provider requests and append-only events with backend-only access. The chat worker runs in the local API and in the existing standalone worker process (`npm run worker` for PostgreSQL deployments). Hosted/serverless API handlers enqueue work but require that persistent worker. Execution continues after the browser closes. Idle polling makes no Gemini or job-source calls. A source lease and saved request state prevent concurrent duplicate execution. Completed ingestion is recovered without replay. Pending Mindcase runs use the persisted remote ID and idempotency key from migration 016. Mantiks saves each job ID before requesting details and persists each returned job immediately. Recovery skips uncertain/already-checked IDs and stays within the original detail-call budget. Other interrupted non-idempotent provider requests are reported as uncertain and not resent automatically. Pending runs have bounded checks.

## API consoles

Each selected search shows a Gemini console and consoles for the providers it used. Request records show the actual allowlisted URL/query and JSON body. Response records show HTTP status, duration and a clearly labelled preview (up to three array elements and bounded string/depth limits). Credentials and raw error pages are omitted. Provider error responses are shown without falsely reporting success or fabricating results. Actual token counts, when available, are stored in the existing Usage records. The app does not invent prices, balances or remaining quotas.

## Validation

`npx tsx --test apps/api/test/discovery-chat.test.ts` tests the Gemini transport through actual Mindcase normalization and SQL ingestion, budgets, provider restrictions, user permissions, queue deduplication, active leases, restart recovery, cancellation, quota failure, log serialization and secret redaction. `npx playwright test tests/ui/mindcase.spec.ts --workers=1` exercises desktop/mobile chat, payloads, consoles and history restoration with synthetic responses, using installed Chrome. No live paid source scan is part of these tests.

## Discovered jobs and verification

Migration 020 moves existing unconfirmed job records into Discovered jobs, preserving source links, contact evidence and confirmed vacancies. All newly fetched proposals appear only in Discovered jobs. Approval saves the reviewed job and moves it to In verification; this does not confirm the vacancy or agreement. Legacy saved records have an explicit Move to verification action. Confirmed vacancies remain in Confirmed jobs.

The Filters button offers text search, exact company, source, presence of contact details, email, phone or missing contacts. Contact presence is not contact verification. `GET /api/discovery/jobs` applies the filters in SQL and returns 25 rows per page and stage-specific company/provider options. Client roles cannot access this internal list. `POST /api/discovery/jobs/:id/verification` requires recruiter/admin permission and records an activity entry. No API scan is needed to move existing records.

Additional checks: `apps/api/test/mantiks-normal.test.ts`, `apps/api/test/discovery-jobs.test.ts`, and `tests/ui/job-stages.spec.ts`. Live Mantiks access currently returns HTTP 401 because the user's trial expired; a replacement backend key/plan is needed for live scans. No contact result or live job yield is guaranteed by the synthetic tests.
