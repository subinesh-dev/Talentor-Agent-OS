import { devFeatures } from "./dev-features";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Copy,
} from "@phosphor-icons/react";
import { api } from "./api";
import "./recruitment-post-preview.css";

type Draft = {
  title: string;
  location: string;
  employment: string;
  body: string;
  applicationUrl: string;
  serviceAgreed: boolean;
  publicLinkConfigured: boolean;
};

const linkedInPostingDocs = "https://learn.microsoft.com/en-us/linkedin/talent/job-postings/api/overview";
const jobstreetEmployer = "https://sg.employer.seek.com/";
const seekIntegrationRequest = "https://sg.employer.seek.com/partners/integration-request/";

const seekConnectionMessages = {
  needs_credentials: "Waiting for SEEK Playground credentials.",
  connected: "Playground connection verified. Direct posting requires a SEEK test hirer.",
  credentials_rejected: "SEEK rejected the credentials. Check the Playground client ID and secret.",
  unavailable: "The Playground check could not complete. Try again shortly.",
};

function JobstreetChannel() {
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);

  async function checkConnection() {
    setChecking(true);
    setMessage("");
    try {
      const result: { status: keyof typeof seekConnectionMessages } = await api("/integrations/seek/playground");
      setMessage(seekConnectionMessages[result.status] ?? seekConnectionMessages.unavailable);
    } catch {
      setMessage(seekConnectionMessages.unavailable);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="post-seek-channel">
      <p className="post-channel-status">Copy the draft, then submit it from your Jobstreet employer account.</p>
      <div className="post-seek-links">
        <a className="secondary" href={jobstreetEmployer} target="_blank" rel="noreferrer">
          Open Jobstreet <ArrowUpRight size={14} aria-hidden="true" />
        </a>
        <a href={seekIntegrationRequest} target="_blank" rel="noreferrer">Request SEEK API access</a>
      </div>
      <button className="secondary" type="button" disabled={checking} onClick={() => void checkConnection()}>
        {checking ? "Checking Playground…" : "Check Playground connection"}
      </button>
      {message && <p className="post-channel-status" role="status">{message}</p>}
    </div>
  );
}

type JobPostRecord = {
  id?: string;
  kind?: string;
  data?: {
    title?: string;
    company?: string;
    vacancyConfirmed?: boolean;
    removedByRecruiter?: boolean;
    retiredDiscoveryProvider?: boolean;
  };
};

export function JobPostsPage({
  records,
  onSaved,
  onReviews,
}: {
  records: JobPostRecord[];
  onSaved: () => Promise<unknown>;
  onReviews: () => void;
}) {
  const [selection, setSelection] = useState("");
  const jobs = records.filter(
    (row) =>
      row.kind === "job" &&
      row.id &&
      row.data?.vacancyConfirmed === true &&
      !row.data.removedByRecruiter &&
      !row.data.retiredDiscoveryProvider,
  );
  const selectedJobId = jobs.find((job) => job.id === selection)?.id ?? "";
  return (
    <section
      className="panel job-posts-panel"
      aria-label="Recruitment post editor"
    >
      {jobs.length ? (
        <>
          <label htmlFor="job-post-vacancy">Confirmed job</label>
          <select
            id="job-post-vacancy"
            value={selectedJobId}
            onChange={(event) => setSelection(event.target.value)}
          >
            <option value="">Select a confirmed job</option>
            {jobs.map(({ id, data }) => (
              <option key={id} value={id}>
                {[data?.title || "Untitled job", data?.company]
                  .filter(Boolean)
                  .join(" · ")}
              </option>
            ))}
          </select>
          {selectedJobId && (
            <RecruitmentPostPreview
              key={selectedJobId}
              jobId={selectedJobId}
              onSaved={onSaved}
              onReviews={onReviews}
            />
          )}
        </>
      ) : (
        <p>Confirm a job in the Jobs tab to prepare a recruitment post.</p>
      )}
    </section>
  );
}

function RecruitmentPostPreview({
  jobId,
  onSaved,
  onReviews,
}: {
  jobId: string;
  onSaved: () => Promise<unknown>;
  onReviews: () => void;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [body, setBody] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState(0);
  const path = `/jobs/${encodeURIComponent(jobId)}`;
  const localApplication = `/apply?job=${encodeURIComponent(jobId)}`;

  useEffect(() => {
    let active = true;
    api(`${path}/post-preview`)
      .then((data: Draft) => {
        if (!active) return;
        setDraft(data);
        setBody(data.body);
      })
      .catch((failure: Error) => {
        if (active) setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, [path, retry]);

  async function saveDraft() {
    if (!draft?.serviceAgreed || !body.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api(`${path}/draft`, "POST", { kind: "recruitment_post", body });
      setSaved(true);
      setStatus("Draft saved to Recruitment reviews.");
      void onSaved().catch(() => {});
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copyDraft() {
    if (!draft?.serviceAgreed || !body.trim()) return;
    try {
      await navigator.clipboard.writeText(
        draft.publicLinkConfigured
          ? `${body.trim()}\n\nApply: ${draft.applicationUrl}`
          : body.trim(),
      );
      setError("");
      setStatus(
        draft.publicLinkConfigured
          ? "Draft and application link copied."
                    : devFeatures
            ? "Draft text copied. Choose an application method in Jobstreet."
            : "Draft text copied. Add a public application link before posting.",
      );
    } catch {
      setError(
        "Clipboard unavailable. You can select and copy the text from the editor.",
      );
    }
  }

  if (!draft)
    return error ? (
      <p role="alert">
        {error}{" "}
        <button
          className="secondary"
          type="button"
          onClick={() => {
            setError("");
            setRetry((value) => value + 1);
          }}
        >
          Retry
        </button>
      </p>
    ) : (
      <p role="status">Preparing recruitment draft…</p>
    );

  const applyControl = draft.serviceAgreed ? (
    <a
      className="post-preview-apply"
      href={localApplication}
      target="_blank"
      rel="noreferrer"
    >
      Apply <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  ) : (
    <span
      className="post-preview-apply post-preview-apply-inactive"
      aria-disabled="true"
    >
      Apply
    </span>
  );

  return (
    <div className="post-composer">
      <div className="post-composer-editor">
        <label htmlFor="post-draft-body">Post draft</label>
        <textarea
          id="post-draft-body"
          rows={12}
          maxLength={5000}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            setSaved(false);
            setStatus("");
          }}
        />
      </div>
      <section className="post-composer-preview" aria-label="Job post preview">
        <h2 className="post-preview-label">{devFeatures ? "Jobstreet draft preview" : "LinkedIn preview"}</h2>
        <article className="post-preview-card">
          <header className="post-preview-header">
            <div className="post-preview-brand">
              <span>
                <img src={import.meta.env.BASE_URL + "favicon.png?v=3"} alt="" width={25} height={25} />
              </span>
              <strong>Talentor</strong>
            </div>
            <h3>{draft.title}</h3>
            {draft.location && (
              <p className="post-preview-meta">{draft.location}</p>
            )}
            {draft.employment && (
              <span className="post-preview-employment">
                {draft.employment}
              </span>
            )}
            <div className="post-preview-primary-action">{applyControl}</div>
          </header>
          <div className="post-preview-description">
            <h4>About the job</h4>
            <p className="post-preview-body">
              {body.trim() || "Add post text to see the preview."}
            </p>
          </div>
        </article>
        {devFeatures ? (
          <JobstreetChannel />
        ) : (
          <p className="post-channel-status">
            LinkedIn publishing requires an approved partner connection.{" "}
            <a href={linkedInPostingDocs} target="_blank" rel="noreferrer">
              Integration requirements
            </a>
          </p>
        )}
      </section>
      <div className="post-composer-actions">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {status && <p role="status">{status}</p>}
        <div className="button-row">
          {saved ? (
            <button type="button" className="primary" onClick={onReviews}>
              Open recruitment reviews
            </button>
          ) : (
            <>
              <button
                type="button"
                className="secondary"
                disabled={busy || !draft.serviceAgreed || !body.trim()}
                onClick={() => void copyDraft()}
              >
                <Copy size={17} /> Copy draft
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || !draft.serviceAgreed || !body.trim()}
                onClick={() => void saveDraft()}
              >
                Save draft for review
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
