import { useEffect, useState, type ReactNode } from "react";
import { Check, CircleNotch, PaperPlaneRight, Plus, Sparkle, X } from "@phosphor-icons/react";
import { api } from "./api";
import "./agent-match.css";

type Job = { data: { title?: string; company?: string } };

export type JobScorecard = {
  revision: number;
  criteria: { mustHaves: string[]; niceToHaves: string[] };
  origin: "job" | "recruiter";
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

function buildSearchSummary(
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
  if (focus.trim()) {
    summary += ` Search focus: ${focus.trim()}.`;
  }
  return summary;
}

type SearchChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

export function JobRequirementsPanel({
  job,
  jobId,
  scorecard,
  onSaved,
  hideAddInput = false,
  targetingBar,
}: {
  job: Job;
  jobId: string;
  scorecard: JobScorecard | null;
  onSaved: (updated: JobScorecard) => void;
  hideAddInput?: boolean;
  targetingBar?: ReactNode;
}) {
  const [newText, setNewText] = useState("");
  const [newBucket, setNewBucket] = useState<"mustHaves" | "niceToHaves">(
    "mustHaves",
  );
  const [editing, setEditing] = useState<{
    bucket: "mustHaves" | "niceToHaves";
    index: number;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const [editBucket, setEditBucket] = useState<"mustHaves" | "niceToHaves">("mustHaves");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [searchFocus, setSearchFocus] = useState("");
  const [chatPrompt, setChatPrompt] = useState("");
  const [chatMessages, setChatMessages] = useState<SearchChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");

  useEffect(() => {
    setSearchFocus("");
    setChatPrompt("");
    setChatMessages([]);
    setChatError("");
  }, [jobId]);

  if (!scorecard) {
    return <p className="muted">Loading search details…</p>;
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
  const remaining = Math.max(0, 12 - items.length);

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

  const handleAdd = async () => {
    if (saving) return;
    const trimmed = newText.trim();
    if (!trimmed) return;
    if (remaining <= 0) {
      setError("Maximum 12 requirements reached.");
      return;
    }
    if (
      items.some((item) => item.text.toLowerCase() === trimmed.toLowerCase())
    ) {
      setError("That requirement is already listed.");
      return;
    }
    const nextMust = [...scorecard.criteria.mustHaves];
    const nextNice = [...scorecard.criteria.niceToHaves];
    if (newBucket === "mustHaves") nextMust.push(trimmed);
    else nextNice.push(trimmed);
    if (await saveCriteria(nextMust, nextNice)) {
      setNewText("");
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

  const handleChatSend = async () => {
    const prompt = chatPrompt.trim();
    if (!prompt || chatBusy || saving) return;
    setChatBusy(true);
    setChatError("");
    try {
      const result: {
        criteria?: { mustHaves?: string[]; niceToHaves?: string[] };
        focus?: string;
        message?: string;
      } = await api("/matches/revise-criteria", "POST", {
        jobId,
        prompt,
        criteria: scorecard.criteria,
        focus: searchFocus,
      });
      const nextMust = Array.isArray(result.criteria?.mustHaves)
        ? result.criteria.mustHaves
        : scorecard.criteria.mustHaves;
      const nextNice = Array.isArray(result.criteria?.niceToHaves)
        ? result.criteria.niceToHaves
        : scorecard.criteria.niceToHaves;
      const criteriaChanged =
        JSON.stringify(nextMust) !== JSON.stringify(scorecard.criteria.mustHaves) ||
        JSON.stringify(nextNice) !== JSON.stringify(scorecard.criteria.niceToHaves);
      if (criteriaChanged) {
        const updated: JobScorecard = await api(
          "/jobs/" + encodeURIComponent(jobId) + "/match-scorecard",
          "PUT",
          {
            revision: scorecard.revision,
            criteria: { mustHaves: nextMust, niceToHaves: nextNice },
          },
        );
        onSaved(updated);
      }
      if (typeof result.focus === "string") {
        setSearchFocus(result.focus);
      }
      const reply =
        typeof result.message === "string" && result.message.trim()
          ? result.message.trim()
          : "Updated search criteria.";
      setChatMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-u`, role: "user", text: prompt },
        { id: `${Date.now()}-a`, role: "assistant", text: reply },
      ]);
      setChatPrompt("");
    } catch (cause) {
      setChatError(
        cause instanceof Error
          ? cause.message
          : "Could not update search criteria with AI.",
      );
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <div className="agent-req-panel">
      <div className="agent-search-summary">
        <span className="agent-search-section-label">Candidate search summary</span>
        <p>{buildSearchSummary(job, scorecard, searchFocus)}</p>
      </div>
      <p className="muted">
        {scorecard.revision > 0 ? `Revision ${scorecard.revision} · ${scorecard.origin === "recruiter" ? "Recruiter edited" : "From job description"}` : "Draft scorecard"}
      </p>
      {targetingBar}
      {!hideAddInput && (
      <div className="agent-req-input-row">
        <input
          type="text"
          value={newText}
          maxLength={350}
          disabled={saving || remaining <= 0}
          placeholder="Requirement (ex: Python programming)"
          aria-label="Add requirement"
          onChange={(event) => {
            setError("");
            setNewText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void handleAdd();
            }
          }}
        />
        <select
          aria-label="Requirement priority"
          value={newBucket}
          disabled={saving || remaining <= 0}
          onChange={(event) =>
            setNewBucket(event.target.value as "mustHaves" | "niceToHaves")
          }
        >
          <option value="mustHaves">Required</option>
          <option value="niceToHaves">Preferred</option>
        </select>
        <button
          type="button"
          className="primary"
          disabled={saving || remaining <= 0 || !newText.trim()}
          onClick={() => void handleAdd()}
        >
          <Plus size={15} aria-hidden="true" /> Add
        </button>
      </div>
      )}
      <small className="muted agent-req-hint">
        {remaining > 0
          ? `You can add ${remaining} more requirement${remaining === 1 ? "" : "s"} · Click any tag to edit`
          : "Maximum 12 requirements reached · Click any tag to edit or remove"}
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {items.length ? (
        <div
          className="agent-req-tags"
          role="list"
          aria-label="Job requirements"
        >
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
        <p className="muted">No requirements added yet. Add one above.</p>
      )}
      <div className="agent-search-chat" aria-label="AI search assistant">
        <div className="agent-search-chat-head">
          <Sparkle size={15} weight="fill" aria-hidden="true" />
          <span>Refine search with AI</span>
        </div>
        {chatMessages.length > 0 ? (
          <div className="agent-search-chat-messages" role="log" aria-live="polite">
            {chatMessages.map((msg) => (
              <div
                key={msg.id}
                className={"agent-search-chat-bubble is-" + msg.role}
              >
                {msg.text}
              </div>
            ))}
          </div>
        ) : (
          <p className="muted agent-search-chat-empty">
            Chat with the AI to add, remove, or switch required and preferred points, or adjust how candidates are searched.
          </p>
        )}
        {chatError && (
          <p className="error" role="alert">
            {chatError}
          </p>
        )}
        <form
          className="agent-search-chat-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void handleChatSend();
          }}
        >
          <textarea
            rows={2}
            maxLength={600}
            disabled={chatBusy || saving}
            aria-label="Ask AI to adjust search requirements and preferred skills"
            placeholder="e.g. Make Docker preferred instead of required, and add RAG pipeline experience…"
            value={chatPrompt}
            onChange={(event) => {
              setChatError("");
              setChatPrompt(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void handleChatSend();
              }
            }}
          />
          <button
            type="submit"
            className="primary agent-search-chat-send"
            disabled={chatBusy || saving || !chatPrompt.trim()}
          >
            {chatBusy ? (
              <CircleNotch size={15} className="agent-chat-spin" aria-hidden="true" />
            ) : (
              <PaperPlaneRight size={15} weight="fill" aria-hidden="true" />
            )}
            <span>{chatBusy ? "Updating…" : "Send"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
