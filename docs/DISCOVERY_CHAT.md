# Job discovery on Vercel

This guide describes the Vercel Queue execution option. For the persistent Instabox API and SQL worker, follow the [deployment guide](DEPLOYMENT.md) instead and do not enable Vercel Queue for the same discovery runs. The Instabox runtime invokes the compiled graph code in-process; it does not require a LangSmith-hosted Agent Server.

## Supported sources

Mindcase, Greenhouse, Lever and Ashby are the only active discovery sources. Gemini plans searches; it is not a job source. Requests for other providers are rejected by backend validation. Retired adapter tests are retained under apps/api/test/legacy as historical references, outside the active test glob.

Ask: "Find up to 20 jobs in Singapore using Mindcase only" or "Find up to 5 jobs in Singapore using Ashby board airwallex". Public-board searches require an explicit board slug or official URL; the assistant never invents employers. Mindcase requires its backend key and MINDCASE_JOB_SEARCH_ENABLED=true. Published contact details are preserved when supplied; they are not guaranteed and are not automatically verified. No outreach is sent.

## Cloud execution

The WITH HIM ONLY team is on Pro (verified in the billing UI). Production uses @vercel/queue 0.11.0 in iad1. Set TALENTOR_HOSTED_API=true, DATABASE_MODE=postgres, private DATABASE_URL, GEMINI_API_KEY, MINDCASE_API_KEY, MINDCASE_JOB_SEARCH_ENABLED=true, DISCOVERY_QUEUE_ENABLED=true and a generated CRON_SECRET. No separate backend/worker server is required for job discovery. Other legacy agent tasks still use their existing worker and are outside this discovery migration.

POST /api/discovery/chat atomically saves the SQL run and an outbox row. It publishes only the run ID to talentor-discovery, with the run ID as the queue idempotency key. api/discovery-worker.ts receives queue notifications through the SDK, which fetches the actual payload from the authenticated queue service. One delivery performs one bounded SQL-backed processing pass. Pending Mindcase results retry the queue delivery with a delay, reusing the saved remote run ID and idempotency key. Completed or cancelled runs acknowledge duplicate deliveries without another model/provider request. A PostgreSQL advisory transaction lock and live SQL leases limit execution to one cloud discovery run at a time.

Queue invocations are limited to 120 seconds; visibility timeout is 180 seconds. Source/model calls have shorter deadlines. Model recovery is bounded to two calls, provider checks to 20, queue deliveries to 80 and total run age to one hour. Database failures back off. Uncertain paid requests are never blindly repeated. No model calls run while idle.

An authenticated one-minute recovery invocation at /api/discovery-recovery only publishes unsent outbox rows and marks expired runs failed. It never schedules new searches or runs Gemini while idle. This closes the crash gap between the database commit and queue publication, even when the browser has closed. CRON_SECRET protects this route. The function-specific rewrites must precede the general API proxy rewrite.

Queues and Function execution are metered under Vercel's current plan terms; no additional subscription was purchased. Mindcase may consume prepaid credits. Search counts are maximum unique eligible results, not guarantees.

## Records and provider retirement

All fetched jobs appear in Discovered jobs. Approval moves a reviewed job into In verification; only recorded client confirmation makes it a confirmed vacancy. Filters apply in SQL across all pages. Contact presence does not mean verified contact.

Migration 022 disables retired-provider sources, cancels their active plans and removes their jobs from active lists using retiredDiscoveryProvider. Existing links, recovery data and append-only activity are retained. Mindcase and public-board jobs remain. This is a recoverable removal, not a destructive purge.

## Verification

npm test covers queue outbox retries, saved-run resumption, duplicate delivery, cancellation, leases, permissions, source restrictions and recruiter review. npm run typecheck and npm run build validate the production bundle. Live smoke tests submit one bounded Mindcase search and one public-board search, close the browser and observe completion through the API. No candidate records or private resumes are sent to Gemini.
