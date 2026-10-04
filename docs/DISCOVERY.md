# Automatic Singapore job discovery

1. Start local development with npm run dev, or start a persistent hosted worker with npm run worker using the same private PostgreSQL database as the API.
2. Sign in as an internal recruiter or administrator. Open Job Discovery → Singapore job discovery → Sources and coverage.
3. Select Greenhouse, Lever or Ashby. Enter the employer board identifier from its published careers URL and the published company name. Add each board once; it remains configured across restarts. These platforms host employer boards and are not necessarily third-party recruitment agencies.
4. Choose a scan interval (15 minutes to 24 hours), then use the discovery switch to turn it on. Confirm that Background worker connected is shown. The first due board is claimed on a worker tick; configured boards are scanned sequentially. Queue scan now makes that board due; it does not bypass the switch, source pause or worker requirement.
5. Inspect Discovered jobs awaiting approval. Open Review job, check the original announcement, edit the fields and choose Approve and add to Recruitment or Reject job. The original source link is immutable. Approval creates the job and a prospect company only; it does not confirm vacancy availability or service agreement, invent contacts, send mail or publish an advert.
6. Continue contact evidence review, vacancy confirmation, service agreement and the existing recruitment workflow from Recruitment.

The discovery schedule is separate from the existing explicit manual public-board import form. Automated scans always stage proposals and cannot import them directly. The manual import form remains available for a recruiter intentionally importing a board immediately.

## Coverage and operating limits

- Only configured public employer boards are scanned. Each scan examines up to 5,000 postings and saves up to 500 Singapore results and stages only explicit Singapore locations, across all categories. It cannot discover every Singapore vacancy or enumerate every employer board.
- LinkedIn, Indeed, JobStreet and MyCareersFuture show approved API/feed required. No scraping adapter is implemented for them. Integrations require authorised access and a supported documented endpoint or licensed feed.
- Defaults: OFF, no sample jobs. When no sources exist, startup configures real public boards for Adyen, Stripe and Airwallex; it preserves existing sources and pauses. Maximum 50 saved boards. Existing approved/rejected fingerprints are not requeued; changed descriptions for an existing URL do not automatically overwrite a reviewed job.
- The latest 100 pending proposals are shown; older items appear as newer ones are reviewed. No bulk auto-approval is provided.
- One board per worker tick, 15-second polling, 120-second fenced lease. An expired lease is recoverable after a restart; late results from an old claim are discarded. A source failure retries after 2 then 4 minutes, then returns to its normal schedule. Source status shows failures without provider error payloads or secret contents.
- Switching off prevents new claims and discards fetched results before staging if a scan was already in flight. Pausing a board works independently of the global switch.
- Deterministic collection and validation consume no AI model calls. Job content is stored as untrusted evidence; it cannot select fetch endpoints, invoke tools or alter instructions. No candidate data is sent to Gemini by this feature.
- Internal recruiter/admin permissions are enforced in the backend. Client sessions cannot access discovery. New tables have RLS and revoked public/anon/authenticated grants; access runs through authenticated backend routes.
- Proposals and schedules persist in operational SQL. Approval and Recruitment creation happen in one transaction, preserving the retrieval time and preventing double approval. Decisions and configuration changes are appended to activity history.

## Hosting

Vercel hosts the request API and dashboard but does not run this polling worker. A persistent worker host is required for 24-hour operation. Supabase is the database; connecting it alone does not start the worker. No new paid infrastructure, external delivery or public deployment is enabled by this change. See DEPLOYMENT.md for existing Windows and persistent-worker setup.

## API

All endpoints below require an authenticated internal recruiter/admin session and the existing origin protections. JSON request bodies are validated on the backend.

| Method | Endpoint | Operation |
|---|---|---|
| GET | /api/discovery | Schedule, worker status, source status, review counts and latest 100 pending proposals |
| PUT | /api/discovery | Set enabled boolean and intervalMinutes integer, 15–1440 |
| POST | /api/discovery/sources | Add provider (greenhouse/lever/ashby), board identifier and companyName |
| PATCH | /api/discovery/sources/:id | Set enabled boolean, or scanNow: true to mark due |
| POST | /api/discovery/proposals/:id/review | decision approved/rejected, optional validated job edits and note (max 1000 characters) |

Review returns a Recruitment recordId on approval. Unknown IDs return 404; repeated decisions return 409; source-link changes return 422. Permission failures return 403. No public unauthenticated trigger endpoint exists.

## Navigation and live visibility

Discovery now has its own Job Discovery tab. Automated controls, the job-review inbox and the existing manual Public job sources form all live there. Recruitment contains saved recruitment records. Task execution and draft approvals are combined under Work Queue, with All tasks and Needs review views; existing task/approval shortcuts open the appropriate view. Sidebar order: Dashboard, Agent Team, Job Discovery, Recruitment, Search Mandate, Work Queue, Settings.

Migration 009 records fetching/validating/idle scan phases and scan start time. Job Discovery shows the claimed employer board and platform, current processing stage, worker status, next due board and recent append-only scan/review events. Its browser status refresh is every five seconds; this does not execute scans or consume model calls. Short scans may finish between refreshes, so their start/completion remain visible in the timeline. Offline worker, paused schedule and interrupted leases are distinct from an active scan. No token or private error payload is exposed by the progress API.

GET /api/discovery?statusOnly=true returns activity, counts, schedule and source progress without proposal descriptions. The UI uses this for five-second updates and refreshes the full review inbox every 30 seconds while visible.

The switch is a visual On/Off toggle. The former process boxes were explanatory labels and have been removed; the live panel shows the current board, action and next run. Starter boards were verified against their public endpoints, but their future availability and vacancy counts can change. Review is still required before Recruitment import.
