# Google Sheets and real recruitment records

Workbook: https://docs.google.com/spreadsheets/d/14HXWJ_rN1bDG24V72xz24XeNImvc9910YAbeWu2BPpk/edit

The workbook was empty when inspected. It now contains Guide, Clients, Jobs, Candidates and Placements tabs, with stable headers and no sample records. No real recruitment data has been imported yet.

## First-run account

Normal startup no longer seeds demo users or recruitment data. Previously seeded accounts are disabled. Open http://127.0.0.1:5173 and create an administrator with your name, email and a password of at least 14 characters. Retrieve the one-time setup token from `.data/setup-token.txt` on the computer running the backend; do not share it. Setup deletes that token. Sign in with your new account.

## Connect the website

The Google Drive connector in Codex is independent of the website. Its access cannot be transferred into the app.

1. In your Google Cloud project, enable the Google Sheets API.
2. Create a service account and obtain its JSON credential file. Store it outside Git and outside frontend assets, preferably outside the project. Do not paste the key into chat.
3. Share only this workbook with the service-account email (`client_email`). Viewer access is sufficient: the implemented website adapter is read-only.
4. Set these backend variables in the existing root `.env`; do not overwrite other settings:

   ```dotenv
   GOOGLE_SHEETS_ID=14HXWJ_rN1bDG24V72xz24XeNImvc9910YAbeWu2BPpk
   GOOGLE_SERVICE_ACCOUNT_FILE=C:/private/talentor-sheets-service-account.json
   AI_PROVIDER=disabled
   ```

5. Restart the API. Sign in as an administrator and open Connections. Use Open data-entry workbook, then Import workbook after entering rows.

The adapter signs a service-account JWT on the backend with a read-only Sheets scope, caches its short-lived access token in memory and reads four bounded ranges. Neither private key nor access token is returned to the browser. See Google's [server authentication documentation](https://developers.google.com/identity/protocols/oauth2/service-account) and [Sheets values API](https://developers.google.com/workspace/sheets/api/guides/values).

## Entry order

Use stable, unique IDs containing letters, numbers, underscores or hyphens.

1. Clients: ID and company name; public contact fields require a contact-evidence HTTPS URL.
2. Jobs: ID, title, company, category, Singapore location and the original HTTPS job-post URL. clientId links to a Client ID. Requirements use `|` separators.
3. Candidates: ID, name, email, consent TRUE, and optional jobId. Restrict workbook sharing. Use short job-related experience summaries only; resume files remain in private app storage.
4. Placements: ID, candidateId, jobId and status; clientId is optional. Dates use YYYY-MM-DD.

Unknown contacts stay blank. Import does not assert that a contact has been verified. Vacancy confirmation or service agreement requires recorded notes; those flags do not mean an email has been sent or a contract signed by the app.

All rows are validated before a transaction saves any changes. Invalid references, duplicate job-source URLs and invalid locations reject the import. ID-based updates are idempotent. Blank rows do not delete operational records. Imports are limited to 999 data rows per tab and 2,000 records per workbook operation.

The database is the source of truth. A dashboard change to a previously imported record blocks a conflicting Sheet update. Automatic merging, conflict-resolution UI and automatic write-back remain future work. Dashboard CSV exports provide a manual reporting path; candidate exports contain personal information and require authenticated access.

## Local workflow

Add or edit records under Recruitment. Create a task, select a saved vacancy, and describe the requested review. The supported recipe reviews saved source/contact evidence, compares linked applications locally, and drafts a client enquiry. Approve or reject it under Approvals. Approved drafts complete as internal deliverables. External email and publishing remain disabled.

Public source fetching is available separately through Connections → Greenhouse. The task title is recorded; it does not implement unrestricted autonomous web research.

## Readiness limits

This is an operational local foundation, not a complete production search agency system. PostgreSQL deployment, HTTPS, secure cookies, backups/restoration drills, account recovery, scoped client access, retention/deletion policies, PDF extraction and safe external delivery still require implementation or verification. Google runtime credentials are not configured by the chat connection. Tests use isolated synthetic fixtures; those fixtures are never seeded by normal startup.
