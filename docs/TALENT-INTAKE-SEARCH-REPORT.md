# Talent Intake: LinkedIn Candidate Search Report

This report describes the current Talent Intake candidate-search flow: which job data becomes search preferences, what Talentor sends to Mindcase, and what happens to returned profiles. It covers **LinkedIn profile sourcing**, not Mindcase job discovery. The separate job-discovery integration is documented in [MINDCASE.md](./MINDCASE.md).

## Executive summary

Talentor's Profiles API request includes structured search inputs that can be grounded in the job or saved preferences:

- one concise domain/role `searchQuery` and structured current-title filters;
- a search cue inferred from the job text, structured skills, and scorecard;
- location(s), seniority, function, industry, and experience bands when they can be mapped safely;
- other company, school, name, headquarters, language, and recency filters only when explicitly supplied;
- a limit of 25 profiles.

After profile search, Auto Intake now runs Mindcase's LinkedIn Email API for those profile URLs, then runs the Phone Number Lookup API only for profiles with a work email. A result is stored and shown only when both lookups return a valid work email and international phone number. Mindcase's listed rates are US$0.004 per profile, US$0.025 per email, US$0.25 per phone number, and US$0.05 per search page; if all 25 profiles return both contacts, a run is approximately US$7.03.

The full job description, raw skills, notes, and complete scorecard are **not** sent to Mindcase. The builder generically ranks multiword phrases from each job's text against that job's preferred criteria, then falls back to structured skills/scorecard terms; it contains no industry-specific keyword list. It sends one inferred search cue of at most two terms; structured title filters carry the role/title separately. A recruiter can override the cue in Search preferences. The Profiles API has no separate domain-expertise filter. A search cue does not prove a candidate has the knowledge; that must be assessed against the job's scorecard after profiles are returned.

## End-to-end flow

1. **Load the confirmed job.** Intake reads the job record and its existing search settings.
2. **Initialize editable defaults.** The web app derives a title, location, experience, language, skills, and notes from selected `job.data` fields and a few description headings. Location, experience, and language are editable in the Intake controls; the scorecard and search focus can be edited in Search preferences. The AI refinement action can also update saved fields.
3. **Build the provider parameters.** The backend calls `buildCandidateSearch` with job fields, scorecard criteria, and saved preferences. It maps recognized role, seniority, function, location, experience, and language values to Mindcase's structured inputs, omitting unsupported or ambiguous values.
4. **Queue the run.** Search settings are saved per job. If Auto is enabled and Mindcase sourcing is available, a run is queued and processing starts. The run stores the exact `params`, criteria snapshot, scorecard revision, and an idempotency key.
5. **Call Mindcase.** The API key is used only by the backend. A new profile search is a POST; if Mindcase returns a queued/running job, Talentor later fetches its results by remote job ID.
6. **Enrich contacts.** Talentor submits the normalized profile URLs to the LinkedIn Email API, then sends only email matches to the Phone Number Lookup API. These resumable stages keep their own remote job IDs and idempotency keys.
7. **Normalize and assess.** Talentor stores a LinkedIn profile only when both a valid work email and an international phone number match that profile URL, then assesses it against the saved scorecard.

The Intake UI defaults Auto to off when no setting exists. In local development, automatic enqueueing has additional feature-flag requirements; saving preferences only starts a live search if the backend reports LinkedIn search enabled.

## What Talentor derives from the job description

The Intake defaults are assembled in [`extractFromJd`](../apps/web/src/TalentSourcing.tsx#L429). This reads the job's structured `data` fields first and uses limited description parsing as fallback:

| Job data | Current extraction | Used in Mindcase request? |
|---|---|---|
| `title` | Removes a leading `JD` prefix and trailing priority suffix such as `- P3`. For `Manager - Operations`, also adds the common title order `Operations Manager`. | **Yes** — `currentJobTitles`; a role keyword populates `searchQuery`. |
| `location` | Uses a fixed `data.location` or saved location preference. Blank or values beginning with `varies` are omitted rather than replaced with an invented location. | **Yes**, when available — `locations`. |
| `skills` | Uses `data.skills` only when it is an array; joins the values and truncates to 300 characters. | **Partially** — may contribute concise terms to `searchQuery`; no separate skills filter exists. |
| `level`, `experience` | Uses structured level and experience text; explicit year ranges are mapped to Mindcase experience bands. | **Yes**, when confidently mapped — `seniorityLevel`, `yearsOfExperience`. |
| Role function | Inferred from the job title/category only when it clearly matches a Mindcase function. | **Yes**, when mapped — `function`. |
| Industry | Text is not converted into an industry code by guessing. A numeric Mindcase industry selection can be supplied explicitly. | **Yes**, when a provider ID is known — `industry`. |
| Languages | Intake defaults scan the description and structured title, language, skills, experience, education, and requirements fields for the languages supported by Mindcase. The backend also scans these job fields plus scorecard criteria and the saved language preference. | Every detected supported language is sent in `profileLanguages`. |
| `education`, `Job Overview` | Uses structured education or the first line beneath an `Education` heading; combines it with the first line beneath `Job Overview` as notes. | **No.** |
| `company` | Available to the preference-refinement assistant. | **No.** |
| `description` and `requirements` | Used separately to create or refine the scorecard; see below. The builder can extract concise multiword terms from job text. | **Partially.** The full text is not included; inferred terms may be added to `searchQuery`. |

The targeting bar exposes an optional editable Search query override alongside location, experience, and language inputs. Leave it blank to let the builder infer terms from the selected job; the job title remains tied to the selected job unless changed through preference refinement. The request builder also accepts the other documented provider filters as typed preferences; absent values remain omitted.

### Scorecard extraction is separate from provider search

When generating a scorecard, [`generateMatchCriteria`](../apps/api/src/match-criteria.ts#L48) passes sanitized job title, up to 15,000 characters of description, and up to 24 requirements (each limited to 350 characters) to Gemini. It extracts up to 12 job-related criteria into `mustHaves` and `niceToHaves`. If only a title is available, it can infer up to three broad nice-to-have criteria and leaves must-haves empty.

If there is no generated scorecard, [`draftJobScorecard`](../apps/api/src/job-match-scorecard.ts#L22) classifies structured `requirements` as required or preferred based on their wording. These criteria are saved with the candidate-sourcing run and used to assess profiles. They are **not** sent as a criteria array to Mindcase.

The AI preference-refinement route is another separate step: it sends the user instruction, current filters and criteria, and job title/company/location plus at most 1,200 characters of description to Gemini. Its response is saved as settings/scorecard changes. Mindcase is called afterward through the normal search flow; Gemini's request is not the Mindcase request. See [`planAutoPreferencesWithGemini`](../apps/api/src/candidate-sourcing.ts#L279).

## Exact Mindcase request

For a new search, [`processCandidateSearch`](../apps/api/src/candidate-sourcing.ts#L106) sends a server-side request equivalent to:

```http
POST https://api.mindcase.co/v1/data/linkedin/profiles/run?wait=true&wait_timeout=15
Authorization: Bearer <MINDCASE_API_KEY>
Content-Type: application/json
Idempotency-Key: <persisted run UUID>
```

Actual provider body for the latest successful **Manager - Operations** run (no location or language preference was saved at run time):

```json
{
  "params": {
    "searchQuery": "visa application",
    "function": ["18"],
    "seniorityLevel": ["210"],
    "currentJobTitles": ["Manager - Operations", "Operations Manager"],
    "yearsOfExperience": ["3", "4"],
    "maxProfiles": 25
  }
}
```

There were two separate provider rejections. First, the builder sent `operations visa application unit` in `searchQuery`; this was narrowed to the inferred domain cue `visa application`. The next run reached Mindcase with that corrected query, but Mindcase returned HTTP 422 because numeric filter codes were rejected: its live Profiles schema declares `seniorityLevel`, `function`, `industry`, `yearsOfExperience`, and `yearsAtCompany` array items as **strings**, while Talentor's request schema had encoded these as numbers. Talentor now emits and validates string codes, matching the provider's live schema. The latest run then completed successfully: HTTP 200, 25 profiles returned, and all 25 passed normalization. Future 422 responses preserve Mindcase's field validation detail and request ID when supplied, with the HTTP status recorded in diagnostics.

The job's own location reads **"Varies depending on the location"**; the Singapore filter in this example is from the currently saved preference, not the JD. Without an explicit/saved location, the builder omits `locations`. `Visa Application Unit` is inferred from this job's description as the concise `visa application` search cue; role/title matching remains in `function` and `currentJobTitles`. A different job produces its own domain cue. An explicit Search query override takes precedence. No language filter is currently included because the saved preference and job text provide no supported language requirement. The JD states **P3 (Manager Equivalent Grade)** and **5–7 years**; the builder maps that to Mindcase's `seniorityLevel: ["210"]` (Experienced Manager) and `yearsOfExperience: ["3", "4"]` (3–5 and 6–10 year buckets, together covering 5–7). The Operations function maps to `["18"]`. Travel/Tourism or Service industry is described as preferred experience, not a single provider industry code, so it is not guessed into `industry`. Company size, current/past companies, past titles, school, name, company HQ, and recent activity are omitted because this JD does not provide those filters.

### Observed list comparison

The latest run completed on **2026-12-01 08:52 UTC**. The previous completed baseline used `searchQuery: "French"` and `locations: ["Singapore"]`; the latest query used `searchQuery: "visa application"` and omitted `locations` because the saved location preference was blank. These are not geographically like-for-like: the new list includes candidates in India, Malaysia, the United States, Canada, and other locations.

| Result | Previous completed run | Latest completed run |
|---|---:|---:|
| Profiles returned / valid | 25 / 25 | 25 / 25 |
| Open to work | 0 | 8 |
| Not marked open to work | 25 | 17 |
| Recommended by scorecard | 0 | 0 |
| Evidence verdicts across candidate criteria | 199 not found, 51 partial, 25 unassessable | 179 not found, 70 partial, 1 supported, 25 unassessable |

The Talent → Leads UI also had a rendering bug: although its API returned 70 distinct LinkedIn leads, the Leads tab rendered an empty array. It now renders unsaved, unpitched LinkedIn results; at inspection, 60 of those 70 API leads were available in Leads and 10 already matched saved candidate records. The latest 25-profile run is included in that 60.

The request builder supports all documented Profiles **search-mode filters**: `searchQuery`, `locations`, `seniorityLevel`, `function`, `industry`, `yearsOfExperience`, `yearsAtCompany`, `companyHeadcount`, `currentCompanies`, `pastCompanies`, `currentJobTitles`, `pastJobTitles`, `schools`, `names`, `companyHQLocations`, `profileLanguages`, `recentlyChangedJobs`, and `recentlyPostedOnLinkedIn`. The separate URL-fetch input `queries` is not part of job search. Arrays are included only when a value is available. `maxProfiles` remains fixed at 25 because Talentor currently processes at most 25 results per run. Mindcase documents the field names, codes, and accepted language values in its [Profiles API reference](https://mindcase.co/api/linkedin/profiles.md).

Language detection includes each supported language found in job fields, scorecard criteria, or saved preferences; it does not encode proficiency or distinguish required from preferred. The common terms **Mandarin** and **Indonesian** map to Mindcase's accepted values **Chinese** and **Bahasa Indonesia**. Talentor validates the request in [`linkedInCandidateSearch`](../apps/api/src/candidate-sourcing-profile.ts#L20) and builds it in [`buildCandidateSearch`](../apps/api/src/candidate-sourcing-profile.ts#L286). The mocked provider-request assertion is in [`candidate-sourcing.test.ts`](../apps/api/test/candidate-sourcing.test.ts#L47).

The request uses a 25-second client timeout and rejects redirects. The `Idempotency-Key` is generated and persisted with the run so retries do not create an accidental duplicate search.

Once the profile search completes, Talentor makes two additional, resumable calls using the exact normalized LinkedIn profile URLs:

```http
POST https://api.mindcase.co/v1/data/linkedin/emails/run?wait=true&wait_timeout=15
{"params":{"urls":["https://www.linkedin.com/in/example"]}}

POST https://api.mindcase.co/v1/data/people/phone-lookup/run?wait=true&wait_timeout=15
{"params":{"linkedinUrls":["https://www.linkedin.com/in/example"]}}
```

Email results are matched by `profileUrl` and validated as email addresses. Phone results are matched by `profileUrl` and retained only when they normalize to an international `+` number. Each API stage has a distinct idempotency key and saved remote job ID. A failed balance check can be retried from its current stage without repeating completed profile or contact lookups.

If any Mindcase stage returns a `job_id` with `queued` or `running`, Talentor stores that stage's ID and later calls:

```http
GET https://api.mindcase.co/v1/jobs/<remote-job-id>/results
Authorization: Bearer <MINDCASE_API_KEY>
Content-Type: application/json
Idempotency-Key: <persisted run UUID>
```

The polling request has no body. A completed response must contain a non-truncated `data` array; Talentor processes at most 25 profiles. Empty completed results are accepted. HTTP 402, failed/cancelled runs, malformed/incomplete responses, and network errors are recorded as failures.

## Fields sent versus fields used later

| Value | Sent to Mindcase? | How Talentor uses it |
|---|---:|---|
| `searchQuery` | Optional | Inferred role plus concise job-specific terms, or an explicit recruiter override; not a substitute for structured title, company, or experience filters. |
| Current job titles | Yes | Title plus safe title-order variant where applicable. |
| Locations | Optional | Fixed job location or saved recruiter preference; omitted for unknown/variable locations. |
| `seniorityLevel`, `function`, `industry` | Optional | Provider codes derived only when mapping is reliable or explicitly selected. |
| `yearsOfExperience`, `yearsAtCompany` | Optional | Mindcase experience bands derived from explicit ranges/preferences. |
| Company, title, school, name, HQ, and recency filters | Optional | Passed when explicitly supplied; not inferred from unrelated JD data. |
| `profileLanguages` | Optional | Every detected supported language name; omitted when none are found. |
| `maxProfiles: 25` | Yes | Maximum requested results. |
| Profile URLs | Yes, after search | Sent to the email and phone lookup APIs; these are separate paid enrichments. |
| `mustHaves` / `niceToHaves` | No | Stored with the run and used for profile assessment; language names within criteria can contribute to `profileLanguages`. |
| Skills, notes, and raw JD text | Partially | Full text is not included. Concise terms inferred from job text/skills/scorecard can appear in `searchQuery`; the scorecard determines whether profile evidence supports the requirement. |
| Hiring company | No | Not used as `currentCompanies`; that would search current employees of the hiring company rather than the wider candidate pool. |

Typed skills remain evidence for assessment rather than a direct Profiles API field. Explicit experience ranges can become Mindcase experience buckets, while language names and other high-confidence values are mapped to their structured provider fields.

## Profiles API versus Company Employees API

Talent Intake currently uses Mindcase's LinkedIn Profiles API (`/api/linkedin/profiles`) for general job-title-and-location sourcing. Keep this as the default: it does not require the recruiter to identify target companies before searching.

The [Company Employees API](https://mindcase.co/api/linkedin/company-employees.md) is a complementary, targeted-company workflow. Its required `companies` array of LinkedIn company URLs makes it appropriate when the recruiter has a known list of organizations and wants employees from those companies, optionally narrowed by `jobTitles`, `locations`, `seniorityLevels`, `functions`, `industries`, and experience. It is not a direct replacement for broad role-based search because the current Intake flow does not collect or derive a reliable list of target company LinkedIn URLs. The two endpoints should remain separate modes if company-targeted sourcing is added later.

## What is read from Mindcase results

The response is normalized by [`normalizeLinkedInCandidate`](../apps/api/src/candidate-sourcing-profile.ts#L371). It requires a valid LinkedIn `/in/` profile URL and a non-empty name. When present, Talentor stores:

- profile ID and normalized source URL;
- name, headline, location, photo URL, and open-to-work status;
- skills (up to 80 entries);
- languages and proficiency (up to 50 entries);
- About text (up to 4,000 characters);
- up to 30 entries each for experience, education, and projects, with bounded text per entry.

These are response fields, not search filters. Talentor also stores the email and phone number returned by the dedicated lookup APIs, plus phone type when provided. It assesses the stored About/experience/education/projects and skills against the run's scorecard using [`assessLinkedInCandidate`](../apps/api/src/candidate-sourcing-match.ts#L9). Only the LinkedIn profile URL is sent to contact lookup; profile biography and evidence are not sent back to Mindcase.

## Enablement and queueing

- `linkedinCandidateSearchEnabled()` requires `MINDCASE_API_KEY`. In production, the search feature is enabled when the key is configured; outside production, `TALENTOR_LINKEDIN_SOURCING_DEV=false` pauses live searches. See [`candidate-sourcing.ts`](../apps/api/src/candidate-sourcing.ts#L13).
- The Intake Auto switch saves settings through `PUT /api/talent-sourcing/jobs/:jobId/auto`. When enabled and sourcing is available, the backend queues/starts a run. Auto Intake shows the separate contact lookup rates before enabling. The AI refinement endpoint is `POST /api/talent-sourcing/jobs/:jobId/auto/chat`.
- [`enqueueCandidateSearches`](../apps/api/src/candidate-sourcing.ts#L82) is a separate development auto-enqueue path, gated by the Agent Server, `TALENTOR_IMMEDIATE_MATCH_DEV=true`, and `TALENTOR_LINKEDIN_SOURCING_DEV=true`. It considers confirmed jobs with a scorecard containing must-haves and no saved settings/run for that revision.
- The Talent Intake run panel displays the stored request params and sanitized diagnostics; it does not display the API key. See [`TalentSourcing.tsx`](../apps/web/src/TalentSourcing.tsx#L369).

## Code map

| File | Responsibility |
|---|---|
| [`TalentSourcing.tsx`](../apps/web/src/TalentSourcing.tsx#L429) | Derives editable Intake defaults from the selected job; submits saved preferences. |
| [`candidate-sourcing-profile.ts`](../apps/api/src/candidate-sourcing-profile.ts#L20) | Validates and constructs Mindcase search params; normalizes returned LinkedIn profiles. |
| [`candidate-sourcing.ts`](../apps/api/src/candidate-sourcing.ts#L82) | Enqueues runs, saves settings, calls Mindcase, polls remote jobs, and persists results. |
| [`match-criteria.ts`](../apps/api/src/match-criteria.ts#L48) | Extracts scorecard criteria from sanitized job text via Gemini. |
| [`job-match-scorecard.ts`](../apps/api/src/job-match-scorecard.ts#L22) | Builds a structured-requirements fallback scorecard and persists revisions. |
| [`candidate-sourcing-match.ts`](../apps/api/src/candidate-sourcing-match.ts#L9) | Assesses returned profile evidence against scorecard criteria. |
| [`candidate-sourcing.test.ts`](../apps/api/test/candidate-sourcing.test.ts#L40) | Verifies the request body and candidate-result handling with a mocked provider. |

