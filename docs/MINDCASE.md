# Mindcase job discovery

1. Add `MINDCASE_API_KEY` to the backend `.env` using the key from https://console.mindcase.co. Never put it in a VITE variable or commit it.
2. Set `MINDCASE_JOB_SEARCH_ENABLED=true` when ready to use your existing prepaid balance, then restart the API.
3. Open Job Discovery and type “Find 10 accounting jobs in Singapore using Mindcase”. Gemini creates the validated request.
4. The persistent worker starts collection, checks the saved remote run and puts results in Discovered jobs for human review. The count is capped at 50 and locations are currently restricted to Singapore.
5. Follow progress in the Mindcase API console below the chat. Long runs resume automatically using the same remote run ID; you do not need to submit the request again. See DISCOVERY_CHAT.md for the current chat workflow.

The integration uses POST https://api.mindcase.co/v1/data/linkedin/jobs/run?wait=true&wait_timeout=15 and GET /v1/jobs/{job_id}/results. All requests remain server-side. Every POST uses a persisted Idempotency-Key, retained across API restarts; uncertain requests older than 23 hours are blocked before another POST. Terminal failures stop that run. Authentication, balance, rate-limit, malformed response and network failures are visible without logging provider bodies or keys.

Recruiter name/profile come from recruiterName/recruiterUrl when supplied. These remain provider-reported suggestions, not verified contacts. Published description emails retain their evidence URL and snippet. Missing email/phone remain blank. There is no extra enrichment request or automatic message delivery. The job-count limit caps requested rows; available eligible unique jobs may be fewer. Mindcase bills per returned row, including rows later filtered or deduplicated by Talentor; this integration does not estimate or invent wallet balances.

Run `npx tsx --test apps/api/test/mindcase.test.ts` for mocked transport, ingestion, deduplication and restart tests. No paid API call is required. The public LinkedIn Jobs catalog was checked during implementation against the supplied reference. Authenticated paid collection still requires a configured account and a live scan. Mindcase is manual-only; the scheduled discovery worker cannot start paid Mindcase runs.
