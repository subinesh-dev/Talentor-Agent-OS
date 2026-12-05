import { useRef, useState } from "react";
import { CircleNotch, PaperPlaneRight, Sparkle } from "@phosphor-icons/react";
import { api } from "./api";
import type { JobScorecard, SearchChatMessage } from "./JobRequirementsPanel";

type Criteria = JobScorecard["criteria"];

export function RankCriteriaLists({ criteria }: { criteria: Criteria }) {
  return (
    <div className="rank-scorecard-lists">
      {([["Required", criteria.mustHaves], ["Preferred", criteria.niceToHaves]] as const).map(([label, items]) => (
        <div key={label}>
          <h4>{label}</h4>
          {items.length ? <ul>{items.map(item => <li key={item}>{item}</li>)}</ul> : <p className="muted">None</p>}
        </div>
      ))}
    </div>
  );
}

export type RankRevisionProposal = {
  revision: number;
  criteria: Criteria;
  focus: string;
  location: string;
  experience: string;
};

export function useRankCriteriaChat(
  jobId: string,
  scorecard: JobScorecard | null,
  onSaved: (updated: JobScorecard) => void,
  options?: {
    focus?: string;
    location?: string;
    experience?: string;
    onApplied?: (patch: { focus: string; location: string; experience: string }) => void;
  },
) {
  const [messages, setMessages] = useState<SearchChatMessage[]>([]);
  const [prompt, setPrompt] = useState("");
  const [proposal, setProposal] = useState<RankRevisionProposal | null>(null);
  const [pending, setPending] = useState<"send" | "apply" | null>(null);
  const [error, setError] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const messageId = useRef(0);
  const currentProposal = proposal?.revision === scorecard?.revision ? proposal : null;
  const currentFocus = options?.focus ?? "";
  const currentLocation = options?.location ?? "";
  const currentExperience = options?.experience ?? "";

  function append(role: SearchChatMessage["role"], text: string) {
    const id = String(++messageId.current);
    setMessages(previous => [...previous, { id, role, text }]);
    requestAnimationFrame(() => {
      if (log.current) log.current.scrollTop = log.current.scrollHeight;
    });
  }

  async function send() {
    const question = prompt.trim();
    if (!scorecard || !question || pending) return;
    setPending("send");
    setError("");
    try {
      const result = await api("/matches/revise-criteria", "POST", {
        jobId,
        prompt: question,
        criteria: currentProposal?.criteria ?? scorecard.criteria,
        focus: currentProposal?.focus ?? currentFocus,
        location: currentProposal?.location ?? currentLocation,
        experience: currentProposal?.experience ?? currentExperience,
        history: messages.slice(-8).map(({ role, text }) => ({ role, text })),
      }) as { criteria: Criteria; focus?: string; location?: string; experience?: string; message: string };
      append("user", question);
      append("assistant", result.message);
      setPrompt("");
      const nextFocus = typeof result.focus === "string" ? result.focus : currentFocus;
      const nextLocation = typeof result.location === "string" && result.location.trim() ? result.location.trim() : currentLocation;
      const nextExperience = typeof result.experience === "string" && result.experience.trim() ? result.experience.trim() : currentExperience;
      const unchanged =
        JSON.stringify(result.criteria) === JSON.stringify(scorecard.criteria) &&
        nextFocus === currentFocus &&
        nextLocation === currentLocation &&
        nextExperience === currentExperience;
      setProposal(
        unchanged
          ? null
          : {
              criteria: result.criteria,
              revision: scorecard.revision,
              focus: nextFocus,
              location: nextLocation,
              experience: nextExperience,
            },
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gemini could not respond. Try again.");
    } finally {
      setPending(null);
    }
  }

  async function apply() {
    if (!currentProposal || pending) return;
    setPending("apply");
    setError("");
    try {
      const updated: JobScorecard = await api("/jobs/" + encodeURIComponent(jobId) + "/match-scorecard", "PUT", {
        revision: currentProposal.revision,
        criteria: currentProposal.criteria,
      });
      if (currentProposal.location !== currentLocation || currentProposal.experience !== currentExperience) {
        await api("/records/" + encodeURIComponent(jobId), "PATCH", {
          data: {
            ...(currentProposal.location ? { location: currentProposal.location } : {}),
            ...(currentProposal.experience ? { experience: currentProposal.experience } : {}),
          },
        }).catch(() => {});
      }
      onSaved(updated);
      options?.onApplied?.({
        focus: currentProposal.focus,
        location: currentProposal.location,
        experience: currentProposal.experience,
      });
      setProposal(null);
      append("assistant", `Applied changes (scorecard revision ${updated.revision}).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the proposed changes.");
    } finally {
      setPending(null);
    }
  }

  return { messages, prompt, setPrompt, proposal, currentProposal, setProposal, pending, error, setError, log, send, apply };
}

export function RankCriteriaChat({ jobId, scorecard, onSaved }: {
  jobId: string;
  scorecard: JobScorecard | null;
  onSaved: (updated: JobScorecard) => void;
}) {
  const { messages, prompt, setPrompt, proposal, currentProposal, setProposal, pending, error, log, send, apply } =
    useRankCriteriaChat(jobId, scorecard, onSaved);

  return (
    <section className="agent-search-chat" aria-label="Match Evidence Gemini inbox">
      <div className="agent-search-chat-head">
        <Sparkle size={16} weight="fill" aria-hidden="true" />
        <h3>Refine with Gemini</h3>
      </div>
      <p className="muted agent-search-chat-empty">Ask what Rank checks or propose changes to the job’s Required and Preferred criteria.</p>
      {messages.length > 0 && (
        <div className="agent-search-chat-messages" ref={log} role="log" aria-label="Gemini conversation">
          {messages.map(({ id, role, text }) => (
            <div key={id} className={`agent-search-chat-bubble is-${role}`}>
              <span className="sr-only">{role === "assistant" ? "Gemini: " : "You: "}</span>{text}
            </div>
          ))}
        </div>
      )}
      {currentProposal && (
        <div className="rank-chat-proposal">
          <h4>Proposed scorecard</h4>
          <RankCriteriaLists criteria={currentProposal.criteria} />
          <div className="rank-chat-actions">
            <button type="button" className="primary" disabled={!!pending} onClick={() => void apply()}>
              {pending === "apply" ? "Applying…" : "Apply changes"}
            </button>
            <button type="button" className="secondary" disabled={!!pending} onClick={() => setProposal(null)}>Dismiss</button>
          </div>
        </div>
      )}
      {proposal && !currentProposal && <p className="muted" role="status">The scorecard changed. Ask Gemini to revise the latest version.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <form className="agent-search-chat-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
        <textarea
          aria-label="Message Gemini"
          placeholder="Ask a question or request a change"
          rows={2}
          maxLength={16000}
          value={prompt}
          disabled={!scorecard || !!pending}
          onChange={event => setPrompt(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button type="submit" className="primary agent-search-chat-send" disabled={!scorecard || !!pending || !prompt.trim()}>
          {pending === "send" ? <CircleNotch size={15} className="agent-chat-spin" aria-hidden="true" /> : <PaperPlaneRight size={15} aria-hidden="true" />}
          {pending === "send" ? "Asking…" : "Send"}
        </button>
      </form>
    </section>
  );
}
