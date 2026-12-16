import { useEffect, useState } from "react";
import { User } from "@phosphor-icons/react";
import { EmployerAvatar } from "./AgentAvatar";
import { api } from "./api";
import { PitchContacts } from "./PitchContacts";
import "./rank-pitch-jobs.css";

export function RankPitchJobs({ records, onBack, onDetails }: {
  records: ReadonlyArray<{ id: string; kind: string; data: Record<string, any> }>;
  onBack: () => void;
  onDetails: (record: { id: string; kind: string; data: Record<string, any> }) => void;
}) {
  const [jobIds, setJobIds] = useState<string[] | null>(null);
  const [openId, setOpenId] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api("/pitch/jobs").then(
      ({ jobIds }: { jobIds: string[] }) => {
        if (active) setJobIds(jobIds);
      },
      (cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load Pitch jobs.");
      },
    );
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (!jobIds) return;
    const queryId = new URLSearchParams(window.location.search).get("job") || "";
    let storedId = "";
    try {
      storedId = window.sessionStorage.getItem("talentor.pitch.openJob") || "";
    } catch {
      // Storage can be blocked in hardened browser profiles; the URL still works.
    }
    const nextId = queryId || storedId;
    if (nextId) {
      setOpenId(nextId);
      if (storedId) {
        try { window.sessionStorage.removeItem("talentor.pitch.openJob"); } catch { /* ignore */ }
      }
    }
  }, [jobIds]);

  if (error) return (
    <section className="panel" aria-label="Pitch jobs">
      <p role="alert">{error}</p>
      <button type="button" className="secondary" onClick={() => { setError(""); setAttempt((value) => value + 1); }}>Retry</button>
    </section>
  );
  if (!jobIds) return <p role="status" className="muted">Loading Pitch jobs…</p>;

  const jobsById = new Map(records.filter(({ kind }) => kind === "job").map((job) => [job.id, job]));
  const jobs = jobIds.flatMap((id) => {
    const job = jobsById.get(id);
    return job ? [job] : [];
  });
  const openedJob = jobs.find(({ id }) => id === openId);
  if (openedJob) {
    const data = openedJob.data;
    const email = typeof (data.contactEmail || data.email) === "string" ? String(data.contactEmail || data.email).trim() : "";
    const phone = typeof (data.contactPhone || data.phone || data.mobile) === "string" ? String(data.contactPhone || data.phone || data.mobile).trim() : "";
    return (
      <PitchContacts
        records={jobs}
        initialId={openedJob.id}
        initialChannel={email ? "mail" : phone ? "chat" : "mail"}
        onBack={onBack}
        onDetails={onDetails}
      />
    );
  }
  if (!jobs.length) return (
    <section className="panel" aria-label="Pitch jobs">
      <div className="empty">
        <h2>No jobs in Pitch yet</h2>
        <p>Open a job in Rank and choose Move to Pitch.</p>
        <button type="button" className="secondary" onClick={onBack}>Open Rank</button>
      </div>
    </section>
  );
  return (
    <ul className="rank-pitch-jobs" aria-label="Pitch jobs">
      {jobs.map(({ id, data }) => (
        <li
          key={id}
          className="panel rank-pitch-job"
          role="button"
          tabIndex={0}
          aria-label={`Open conversation for ${data.title || "this job"}`}
          onClick={() => {
            setOpenId(id);
            window.history.replaceState(null, "", `/pitch?job=${encodeURIComponent(id)}`);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setOpenId(id);
              window.history.replaceState(null, "", `/pitch?job=${encodeURIComponent(id)}`);
            }
          }}
        >
          <div className="list-card-lead">
            <EmployerAvatar company={data.company} logoUrl={data.logoUrl ?? data.companyLogo} size={56} />
            <div className="rank-pitch-job-copy">
              <h2>{data.title || "Untitled job"}</h2>
              {[data.company, data.location].filter(Boolean).length > 0 && (
                <p className="muted">{[data.company, data.location].filter(Boolean).join(" · ")}</p>
              )}
            </div>
          </div>
          <div className="rank-pitch-recruiter" role="group" aria-label={`Recruiter contact for ${data.title || "this job"}`}>
            <User size={20} aria-hidden="true" />
            <span>{data.contactName || "Recruiter contact"}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
