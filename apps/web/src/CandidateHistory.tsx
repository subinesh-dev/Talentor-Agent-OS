import { useEffect, useState } from "react";
import { api } from "./api";

type History = {
  createdAt?: string;
  indexedAt?: string;
  jobs: { id: string; title: string; company: string; assessedAt?: string; recommended: boolean; stage?: string }[];
  events: { id: string; action: string; detail: string; created_at: string }[];
};

export function CandidateHistory({ candidateId }: { candidateId: string }) {
  const [view, setView] = useState<"jobs" | "history">();
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const endpoint = "/candidates/" + encodeURIComponent(candidateId) + "/history";
  useEffect(() => {
    if (!view) return;
    let active = true;
    setError("");
    void api(endpoint).then((result: History) => {
      if (active) setHistory(result);
    }).catch((cause: Error) => {
      if (active) setError(cause.message);
    });
    return () => { active = false; };
  }, [endpoint, reload, view]);

  async function saveNote() {
    setSaving(true);
    try {
      await api(endpoint + "/note", "POST", { text: note.trim() });
      setNote("");
      setReload((value) => value + 1);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const timeline = history ? [
    ...history.events.map((event) => ({
      key: event.id, timestamp: event.created_at,
      label: event.action === "candidate.note" ? event.detail
        : event.action === "record.updated" ? "Candidate profile updated"
          : event.detail.replace(/Candidate [a-f0-9]{64} moved to /i, "Moved to ").replace(/Removed candidate [a-f0-9]{64} from /i, "Removed from "),
    })),
    ...history.jobs.filter((job) => job.assessedAt).map((job) => ({
      key: "assessed:" + job.id, timestamp: job.assessedAt!, label: "Assessed for " + job.title,
    })),
    ...(history.indexedAt ? [{ key: "index", timestamp: history.indexedAt, label: "Résumé indexed" }] : []),
    ...(history.createdAt ? [{ key: "created", timestamp: history.createdAt, label: "Candidate profile added" }] : []),
  ].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)) : [];

  return (
    <section className="candidate-activity" aria-label="Candidate activity">
      <div className="candidate-activity-actions">
        <button type="button" className="secondary" aria-pressed={view === "jobs"} onClick={() => setView(view === "jobs" ? undefined : "jobs")}>Find matching jobs</button>
        <button type="button" className="secondary" aria-pressed={view === "history"} onClick={() => setView(view === "history" ? undefined : "history")}>Profile history</button>
      </div>
      {view && error && <p role="alert">{error}</p>}
      {view && !history && !error && <p role="status">Loading candidate activity…</p>}
      {view === "jobs" && history && (history.jobs.length ? (
        <ul>{history.jobs.map((job) => <li key={job.id}>
          <strong>{job.title}</strong> · {job.company} · {job.stage || (job.recommended ? "Recommended" : "Needs review")}
          {job.assessedAt && <> · <time dateTime={job.assessedAt}>{new Date(job.assessedAt).toLocaleDateString()}</time></>}
        </li>)}</ul>
      ) : <p>No saved match evidence for this candidate yet.</p>)}
      {view === "history" && history && (
        <>
          <ol>{timeline.map((event) => <li key={event.key}><time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleDateString()}</time> · {event.label}</li>)}</ol>
          <label>Recruiter note<textarea rows={2} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <button className="secondary" type="button" disabled={saving || !note.trim()} onClick={() => void saveNote()}>Save note</button>
        </>
      )}
    </section>
  );
}
