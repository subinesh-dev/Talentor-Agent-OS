# Search mandates, sourcing, assessment and client review

The new Search Mandates area supports private executive search, professional search and standard recruitment. It does not require a public job advertisement. Normal startup creates no sample mandates or candidates.

## Start a search

1. Sign in as an administrator or recruiter. Add the client under Recruitment if it does not exist.
2. Open Search Mandates → New mandate. Record the title, search type, business objectives, success criteria, compensation, confidentiality and accountable owner.
3. Enter the assessment rubric one criterion per line: `Criterion title | Evidence expected | Weight from 1 to 5`. IDs are saved with the rubric. Criteria cannot change after the first scorecard, so existing comparisons remain meaningful.
4. In Brief, add milestones and their due dates. Update milestones as the search progresses.
5. Assign recruiters through Manage access. All mandates require membership; an administrator can oversee every mandate. “Standard” does not make a mandate public.

## Research and source candidates

Use Sourcing to record target companies, excluded/off-limits companies and the reason for exclusions. Attach public HTTPS source evidence and research notes before marking a target reviewed. Coverage means reviewed recorded targets, not proof that every suitable person in the market has been found.

In Pipeline, create a sourced person with a professional headline, current company, public sources and retrieval/provenance notes. Unknown contact permission stays unknown. Published contact details need source evidence; permitted contact needs a documented basis and scope. Do-not-contact profiles cannot enrol or progress.

Use Link person to create a separate application in the selected mandate. A person may participate in several mandates; stage, evidence, uncertainty, decision notes and permission to share with each client are separate. Duplicate applications to the same mandate are rejected.

Link native applicant imports a reusable identity from an existing non-synthetic application. It does not copy resume contents or infer permission for other searches. The original application and private resume remain in the recruitment subsystem.

Pipeline: Prospect → Longlist → Screening → Shortlist → Interview → Offer → Placed. Withdrawn and Not progressing are recruiter decisions with documented reasons; returning to Prospect is supported. Screening requires recorded contact permission. Shortlisting requires a human interview assessment. Exclusions and contact restrictions are checked again during progression.

Profiles are edited by their owner or an administrator. Team members can read profiles linked to their mandates; this does not grant access to the person's other mandates.

## Assess and compare

Open Assessments → Record assessment. Choose a candidate application and structured interview or reference interview.

- Complete every mandate criterion exactly once.
- Ratings are 1–5: limited evidence, developing, meets criteria, strong, exceptional. These are human rubric ratings, not validated psychometric scores.
- Each rating requires criterion-specific evidence. Leave the rating blank if evidence is unavailable and record the missing information.
- Add assessor feedback. The backend records the signed-in assessor identity and time.
- Reference interviews require separately documented candidate consent. The OS records evidence; it does not call referees or verify that an external interview occurred.

Scorecards are append-only. Add another scorecard to correct or expand evidence. The comparison screen and CSV report use each candidate's latest interview scorecard and show missing information. They do not rank candidates or automatically reject anyone.

Psychometric testing remains Connection required. No provider is configured, no test is executed, and no AI-generated test results are created. An authorised provider and qualified assessor are still needed.

## Client collaboration

Administrators create accounts through Search Mandates → Team accounts. Client reviewer accounts must be attached to a real client organisation. Assign the reviewer to the matching mandate in Brief → Manage access. No invitation email is sent; deliver initial access through an approved secure channel. Account recovery/MFA remain future work.

Under Client review, prepare a progress report or candidate presentation:

- Progress publications include your reviewed summary and a snapshot of the mandate milestones.
- Shortlist publications require a shortlisted-or-later application and recorded candidate permission to share with that client.
- Review the client-visible summary carefully. The snapshot includes candidate name/headline and stage, but does not automatically copy contact data, internal evidence notes, private scorecards or references.
- Publishing is an explicit authenticated recruiter action. It does not send an email.

Client accounts sign in to a separate portal. They see only assigned mandates and published material. They cannot access internal briefs, sourcing, candidate/resume APIs, agent controls, exports or the operational dashboard.

Clients record recommendations and feedback. Feedback is append-only and does not advance or reject a candidate. A recruiter records the resulting pipeline decision with evidence and notes.

Revoking mandate membership removes portal access immediately. Withdrawing candidate sharing permission, marking do-not-contact, withdrawing the application or adding its company as an exclusion hides the candidate presentation from portal reads; historical publication snapshots are retained internally for accountability.

## Tasks and deliverables

Queue review task runs a persistent local recipe: Coordinator → research-coverage review → pipeline/assessment-gap review → internal progress draft → approval pause. It reads saved operational records; it does not scrape or discover candidates.

Approve the draft in the existing Approvals area. The worker saves the reviewed internal deliverable and completes the task. Client publication is a separate action in Client review. Tasks and approvals linked to mandates are hidden from unassigned recruiters and client accounts. The existing lease/retry/restart protection applies.

## Implementation

Migration 004 adds relational mandates, members, milestones, companies, people, applications, scorecards, publications, feedback and scoped events. Migration 005 adds the unique native-intake identity link. Tasks carry a mandate foreign key.

The backend owns membership, client organisation checks, stages, exclusions, consent checks and optimistic versions. Assessments, publications, feedback and scoped events reject SQL updates/deletes. Secret keys and private resume text are excluded from activity details and model prompts.

The existing Google workbook still covers recruitment clients, jobs, candidates and placements. Search records remain in the database; automatic Sheet export/sync for mandates is not implemented.

The local platform still needs production hosting/HTTPS, account recovery and MFA, backup/restore verification, richer resume extraction, licensed sourcing/assessment integrations and safe external communications. These four processes are now usable as human-led workflows, not a claim of autonomous search-agency replacement.
