# Cloud-ready Contact Research (experimental feature branch)

This feature is designed around the same PostgreSQL data and task APIs for local development and cloud operation. **It has not been production deployed or integration tested against live websites.** Keep the worker disabled until it passes a controlled test.

## Architecture

- Vercel: React frontend and authenticated API requests; **no browser sessions inside Vercel Functions**.
- PostgreSQL: durable task queue, fenced leases, research findings, review decisions.
- Persistent Node.js browser worker: runs the separate `npm run worker:research -w @talentor/api` command. Deploy as a long-running service with outbound HTTPS.
- Browser: `RESEARCH_BROWSER_MODE=local` uses local Chromium; `RESEARCH_BROWSER_MODE=cloud` uses Browserbase-hosted browser sessions. Both modes execute the same research method.
- Gemini: model-backed interpretation through Stagehand. Configure developer API credentials independently from Gemini consumer subscriptions.
- Existing worker: still handles all other agent types. It must not claim `contact_research` tasks.

## Set up dependencies

Use Node 22+. After checkout run `npm install` to update the workspace package-lock with the Stagehand dependency, then `npm run typecheck`, `npm test`, `npm run build` and browser UI tests. Pin and validate Stagehand v3 APIs before production release.

Example *worker-only* environment variables:

```env
DATABASE_MODE=postgres
DATABASE_URL=postgresql://...    # private secret, not in frontend
RESEARCH_BROWSER_MODE=cloud
BROWSERBASE_API_KEY=...
BROWSERBASE_PROJECT_ID=...
GOOGLE_API_KEY=...
RESEARCH_GEMINI_MODEL=google/gemini-2.5-flash
RESEARCH_MAX_PAGES=4
```

For local development, set `RESEARCH_BROWSER_MODE=local` and install supported Chromium dependencies. Both modes need a network-accessible PostgreSQL database shared with the API.

## Operations

- Open a saved real job in Recruitment; use **Find published HR contact**.
- Request creates a durable `tasks` row tied to `contact_research`. Duplicate queued/running runs return the existing task.
- Worker claims the task with `FOR UPDATE SKIP LOCKED`, refreshes its fenced lease, uses Stagehand to inspect a limited number of public HTTPS pages on the source hostname and saves candidate evidence.
- The UI polls results; a recruiter reads evidence and can verify or reject individual suggestions.
- An existing recruiter-verified contact cannot be overwritten by agent verification.
- No external outreach or application submission occurs.

## Release blockers / follow-ups

1. **Safety**: add browser-level navigation/redirect interception and network sandbox restrictions (DNS/private IP, loopback, cloud metadata, internal networks, downloads, popups, form submissions). A URL-string allowlist is **not enough** to claim SSRF-safe autonomous browsing.
2. **Reliability**: hard-limit the complete browser run (not just per page), handle Chromium crashes, preserve recovered tasks after expired leases, and ensure cancellation closes the browser.
3. **Extraction**: verify Stagehand v3 API and chosen Gemini model compatibility in actual CI; add fixtures for multiple pages, apply pages, contact roles and absence of evidence. Only exact source excerpts with direct provenance should be stored.
4. **Cloud deploy**: configure persistent worker instance with secrets and restarts, test actual Browserbase credentials, and verify PostgreSQL migrations on a staging database. The frontend deployment alone cannot run research.
5. **Coverage**: the initial worker deliberately stays on the source's hostname. Cross-domain careers and applicant tracking transitions need a **separate trusted-domain approval policy**.
6. **Dependencies**: regenerate and commit `package-lock.json` from `npm install`; validate Node build and tests before merging.
7. **Governance**: apply domain rate limits and robots/terms constraints, data retention controls, source-specific permission policy, metrics and cost budgets. Restricted LinkedIn and authenticated pages remain unsupported.

Do not enable the worker in production or merge this branch until the blockers are resolved and tests pass. This is an initial end-to-end feature scaffold, not a verified production service.
