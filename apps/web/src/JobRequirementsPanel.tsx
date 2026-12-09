import { useEffect, useState, type ReactNode } from "react";
import { Check, CircleNotch, PaperPlaneRight, Plus, Sparkle, X } from "@phosphor-icons/react";
import { api } from "./api";
import "./agent-match.css";

type Job = { data: { title?: string; company?: string } };

export type JobScorecard = {
  revision: number;
  criteria: { mustHaves: string[]; niceToHaves: string[] };
  origin: "job" | "recruiter";
  created_at?: string;
};

function formatCriteriaPhrase(items: string[], limit = 3) {
  const clean = items.map((item) => item.trim()).filter(Boolean);
  if (!clean.length) return "";
  if (clean.length === 1) return clean[0];
  if (clean.length <= limit) {
    return `${clean.slice(0, -1).join(", ")} and ${clean[clean.length - 1]}`;
  }
  const extra = clean.length - limit;
  return `${clean.slice(0, limit).join(", ")}, plus ${extra} more`;
}

export function buildSearchSummary(
  job: Job,
  scorecard: JobScorecard,
  focus: string,
) {
  const title = job.data.title?.trim() || "this role";
  const company = job.data.company?.trim();
  const rolePhrase = company ? `${title} candidates for ${company}` : `${title} candidates`;
  const mustPhrase = formatCriteriaPhrase(scorecard.criteria.mustHaves);
  const nicePhrase = formatCriteriaPhrase(scorecard.criteria.niceToHaves, 2);
  const parts = [`Searching for ${rolePhrase}`];
  if (mustPhrase) parts.push(`with required background in ${mustPhrase}`);
  if (nicePhrase) {
    parts.push(
      mustPhrase
        ? `and preferred experience in ${nicePhrase}`
        : `with preferred experience in ${nicePhrase}`,
    );
  }
  let summary = parts.join(", ") + ".";
  if (!mustPhrase && !nicePhrase) {
    summary = `Searching for ${rolePhrase}. Add requirements below or ask the AI assistant to define what to look for.`;
  }
  const trimmedFocus = focus.trim();
  if (trimmedFocus) {
    summary += ` Search focus: ${trimmedFocus}${/[.!?]$/.test(trimmedFocus) ? "" : "."}`;
  }
  return summary;
}

export type SearchChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

export function JobRequirementsPanel({
  job,
  jobId,
  scorecard,
  title,
  onSaved,
  targetingBar,
  searchFocus = "",
  showSearchSummary = true,
  hideMeta = false,
}: {
  job: Job;
  jobId: string;
  scorecard: JobScorecard | null;
  title?: string;
  onSaved: (updated: JobScorecard) => void;
  targetingBar?: ReactNode;
  searchFocus?: string;
  showSearchSummary?: boolean;
  hideMeta?: boolean;
}) {
  const [editing, setEditing] = useState<{
    bucket: "mustHaves" | "niceToHaves";
    index: number;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const [editBucket, setEditBucket] = useState<"mustHaves" | "niceToHaves">("mustHaves");
  const [adding, setAdding] = useState(false);
  const [newDraft, setNewDraft] = useState("");
  const [newBucket, setNewBucket] = useState<"mustHaves" | "niceToHaves">("mustHaves");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setEditing(null);
    setDraft("");
    setAdding(false);
    setNewDraft("");
    setError("");
  }, [jobId]);

  if (!scorecard) {
    return <p className="muted">Loading parameters…</p>;
  }

  const items: Array<{
    bucket: "mustHaves" | "niceToHaves";
    index: number;
    label: string;
    text: string;
  }> = [
    ...scorecard.criteria.mustHaves.map((text, index) => ({
      bucket: "mustHaves" as const,
      index,
      label: "Required",
      text,
    })),
    ...scorecard.criteria.niceToHaves.map((text, index) => ({
      bucket: "niceToHaves" as const,
      index,
      label: "Preferred",
      text,
    })),
  ];

  const saveCriteria = async (mustHaves: string[], niceToHaves: string[]) => {
    setSaving(true);
    setError("");
    try {
      const updated: JobScorecard = await api(
        "/jobs/" + encodeURIComponent(jobId) + "/match-scorecard",
        "PUT",
        {
          revision: scorecard.revision,
          criteria: { mustHaves, niceToHaves },
        },
      );
      onSaved(updated);
      return true;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save requirement.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing || saving) return;
    const trimmed = draft.trim();
    if (!trimmed) {
      setError("Requirement text cannot be empty.");
      return;
    }
    const nextMust = [...scorecard.criteria.mustHaves];
    const nextNice = [...scorecard.criteria.niceToHaves];
    if (items.some((item) => (
      (item.bucket !== editing.bucket || item.index !== editing.index) &&
      item.text.toLowerCase() === trimmed.toLowerCase()
    ))) {
      setError("That requirement is already listed.");
      return;
    }
    const source = editing.bucket === "mustHaves" ? nextMust : nextNice;
    const target = editBucket === "mustHaves" ? nextMust : nextNice;
    if (source === target) {
      source[editing.index] = trimmed;
    } else {
      source.splice(editing.index, 1);
      target.push(trimmed);
    }
    if (await saveCriteria(nextMust, nextNice)) {
      setEditing(null);
      setDraft("");
    }
  };

  const handleDelete = async (
    bucket: "mustHaves" | "niceToHaves",
    index: number,
  ) => {
    if (saving) return;
    const nextMust = scorecard.criteria.mustHaves.filter(
      (_, i) => !(bucket === "mustHaves" && i === index),
    );
    const nextNice = scorecard.criteria.niceToHaves.filter(
      (_, i) => !(bucket === "niceToHaves" && i === index),
    );
    if (editing?.bucket === bucket && editing.index === index) {
      setEditing(null);
      setDraft("");
    }
    await saveCriteria(nextMust, nextNice);
  };

  const handleSaveAdd = async () => {
    const trimmed = newDraft.trim();
    if (!trimmed) {
      setError("Enter a requirement before saving.");
      return;
    }
    const nextMust = [...scorecard.criteria.mustHaves];
    const nextNice = [...scorecard.criteria.niceToHaves];
    (newBucket === "mustHaves" ? nextMust : nextNice).push(trimmed);
    if (await saveCriteria(nextMust, nextNice)) {
      setAdding(false);
      setNewDraft("");
    }
  };

  return (
    <div className="agent-req-panel">
      {showSearchSummary && <div className="agent-search-summary">
        <span className="agent-search-section-label">Candidate search summary</span>
        <p>{buildSearchSummary(job, scorecard, searchFocus)}</p>
      </div>}
      {targetingBar}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="agent-req-toolbar">
        <div className="agent-req-toolbar-info">
          {title && <h3 className="rank-search-criteria-title">{title}</h3>}
          {!hideMeta && (
            <p className="muted">
              {scorecard.revision > 0 ? `Revision ${scorecard.revision} · ${scorecard.origin === "recruiter" ? "Recruiter edited" : "From job description"}` : "Draft scorecard"}
            </p>
          )}
        </div>
        <button
          type="button"
          className="secondary agent-req-add-btn"
          disabled={saving}
          onClick={() => {
            setEditing(null);
            setError("");
            setAdding(true);
          }}
        >
          <span>Add</span>
          <Plus size={14} weight="bold" aria-hidden="true" />
        </button>
      </div>
      {(items.length > 0 || adding) ? (
        <div
          className="agent-req-tags"
          role="list"
          aria-label="Job requirements"
        >
          {adding && (
            <div className="agent-req-tag-editor" role="listitem">
              <input
                type="text"
                value={newDraft}
                maxLength={350}
                disabled={saving}
                autoFocus
                placeholder="Add requirement or preference…"
                aria-label="New requirement or preference"
                onChange={(event) => setNewDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void handleSaveAdd();
                  } else if (event.key === "Escape") {
                    setAdding(false);
                    setNewDraft("");
                    setError("");
                  }
                }}
              />
              <select
                aria-label="New requirement priority"
                value={newBucket}
                disabled={saving}
                onChange={(event) => setNewBucket(event.target.value as "mustHaves" | "niceToHaves")}
              >
                <option value="mustHaves">Required</option>
                <option value="niceToHaves">Preferred</option>
              </select>
              <button
                type="button"
                className="primary"
                disabled={saving}
                onClick={() => void handleSaveAdd()}
                aria-label="Save new requirement"
              >
                <Check size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="secondary"
                disabled={saving}
                onClick={() => {
                  setAdding(false);
                  setNewDraft("");
                  setError("");
                }}
                aria-label="Cancel adding requirement"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          {items.map(({ bucket, index, label, text }) => {
            const isEditing =
              editing?.bucket === bucket && editing.index === index;
            if (isEditing) {
              return (
                <div
                  key={`${bucket}-${index}`}
                  className="agent-req-tag-editor"
                  role="listitem"
                >
                  <input
                    type="text"
                    value={draft}
                    maxLength={350}
                    disabled={saving}
                    autoFocus
                    aria-label={`Edit ${label.toLowerCase()} requirement`}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleSaveEdit();
                      } else if (event.key === "Escape") {
                        setEditing(null);
                        setError("");
                      }
                    }}
                  />
                  <select
                    aria-label="Updated requirement priority"
                    value={editBucket}
                    disabled={saving}
                    onChange={(event) => setEditBucket(event.target.value as "mustHaves" | "niceToHaves")}
                  >
                    <option value="mustHaves">Required</option>
                    <option value="niceToHaves">Preferred</option>
                  </select>
                  <button
                    type="button"
                    className="primary"
                    disabled={saving}
                    onClick={() => void handleSaveEdit()}
                    aria-label="Save requirement"
                  >
                    <Check size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={saving}
                    onClick={() => {
                      setEditing(null);
                      setError("");
                    }}
                    aria-label="Cancel editing"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              );
            }
            return (
              <div
                key={`${bucket}-${index}`}
                className={
                  "agent-req-tag" +
                  (bucket === "niceToHaves" ? " is-preferred" : "")
                }
                role="listitem"
              >
                <button
                  type="button"
                  className="agent-req-tag-text"
                  title={`Click to edit (${label})`}
                  disabled={saving}
                  onClick={() => {
                    setEditing({ bucket, index });
                    setEditBucket(bucket);
                    setDraft(text);
                    setError("");
                  }}
                >
                  <span className="agent-req-tag-kind">
                    {label === "Required" ? "Req" : "Pref"}
                  </span>
                  <span>{text}</span>
                </button>
                <button
                  type="button"
                  className="agent-req-tag-remove"
                  aria-label={`Remove ${text}`}
                  title="Remove requirement"
                  disabled={saving}
                  onClick={() => void handleDelete(bucket, index)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="muted">No requirements added yet. Use the AI assistant to define requirements.</p>
      )}
    </div>
  );
}

export function RefineSearchDrawer({
  open,
  onClose,
  jobTitle,
  searchSummary,
  messages,
  busy,
  error,
  onClearError,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  jobTitle: string;
  searchSummary: string;
  messages: SearchChatMessage[];
  busy: boolean;
  error: string;
  onClearError: () => void;
  onSend: (prompt: string) => Promise<boolean> | boolean;
}) {
  const [prompt, setPrompt] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const submit = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;
    const ok = await onSend(trimmed);
    if (ok) setPrompt("");
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal intake-ai-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Refine search with AI"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <div className="intake-ai-drawer-title">
            <Sparkle size={18} weight="fill" aria-hidden="true" />
            <div>
              <h2>Refine search with AI</h2>
              {jobTitle && <span className="muted intake-ai-drawer-subtitle">{jobTitle}</span>}
            </div>
          </div>
          <div className="modal-header-actions">
            <button
              type="button"
              className="icon-button"
              aria-label="Close AI search assistant"
              title="Close"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="intake-ai-drawer-body">
          {searchSummary && (
            <div className="intake-ai-drawer-summary">
              <span className="agent-search-section-label">Saved search configuration</span>
              <p>{searchSummary}</p>
            </div>
          )}

          {messages.length > 0 ? (
            <div className="intake-ai-drawer-messages" role="log" aria-live="polite">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={"intake-ai-drawer-bubble is-" + msg.role}
                >
                  {msg.text}
                </div>
              ))}
            </div>
          ) : (
            <p className="muted intake-ai-drawer-empty">
              Chat with the AI to update Location, Experience, Language, Required or Preferred points, and search focus. Changes are saved automatically for Auto intake.
            </p>
          )}

          {error && (
            <p className="error intake-ai-drawer-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <form
          className="intake-ai-drawer-footer"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <textarea
            rows={4}
            maxLength={4000}
            disabled={busy}
            autoFocus
            aria-label="Ask AI to adjust search requirements and preferences"
            placeholder="e.g. Change Location to Malaysia, require French, or add RAG pipeline experience…"
            value={prompt}
            onChange={(event) => {
              onClearError();
              setPrompt(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <button
            type="submit"
            className="primary agent-search-chat-send"
            disabled={busy || !prompt.trim()}
          >
            {busy ? (
              <CircleNotch size={15} className="agent-chat-spin" aria-hidden="true" />
            ) : (
              <PaperPlaneRight size={15} weight="fill" aria-hidden="true" />
            )}
            <span>{busy ? "Saving…" : "Send"}</span>
          </button>
        </form>
      </section>
    </div>
  );
}
