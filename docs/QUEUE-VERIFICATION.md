# Vercel discovery verification — 2026-11-13

Team: WITH HIM ONLY. Pro tier confirmed in the team's billing UI. Project: talentor-agent-os.

Live production test closed the Chrome browser after submitting the first search. With no local API server listening on port 4100, Vercel Queues processed the saved run through planning, running and completed.

- Mindcase: requested up to one Singapore job; one new job saved to Discovered jobs. Two traced outbound requests total (Gemini and Mindcase). No additional contact-reveal calls.
- Ashby board airwallex: requested up to one Singapore job; one new job saved to Discovered jobs.
- API execution mode: vercel_queue; external worker required: false.
- Active capabilities: Mindcase, Greenhouse, Lever, Ashby.
- Unauthenticated recovery route: HTTP 401.
- Attempt to create JSearch source: HTTP 400; no provider request sent.
- Active workspace contained zero jobs flagged as retired providers.
- 31 discovered jobs remained after source retirement and the two smoke searches.

Synthetic regression coverage includes SQL outbox retry, stable queue idempotency key, pending Mindcase resume, cancellation, duplicate deliveries, live leases, recovery expiry, source restrictions, permissions and review transitions. Four desktop/mobile tests passed. Retired-provider-specific tests are retained under test/legacy and not included in active npm test.

Queue/function use is metered on the existing Vercel plan; Mindcase uses its own prepaid account. No new paid subscription or external server was provisioned.
