import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowBendUpLeft, ArrowLeft, ArrowsClockwise, CaretDown, ChatCircle, Envelope, Info, PaperPlaneTilt, QrCode } from "@phosphor-icons/react";
import { api, ApiError } from "./api";
import { WhatsAppLinkModal, type WhatsAppLinkStatus } from "./WhatsAppLinkModal";
import { hasJobContact } from "./job-page-labels";
import "./pitch-contacts.css";

type PitchRecord = {
  id: string;
  kind: string;
  data: {
    title?: string;
    company?: string;
    name?: string;
    email?: string;
    phone?: string;
    mobile?: string;
    contactPhone?: string;
    contactEmail?: string;
    contactProfileUrl?: string;
    profileUrl?: string;
    linkedinUrl?: string;
    sourceUrl?: string;
    workflowStage?: string;
    vacancyConfirmed?: boolean;
    agencyRestrictionStatus?: string;
    retiredDiscoveryProvider?: boolean;
    removedByRecruiter?: boolean;
  };
};
type Message = {
  id: string;
  threadId: string;
  direction: "sent" | "received";
  subject: string;
  snippet: string;
  body?: { format: "plain" | "html"; content: string };
  sentAt: number | null;
};

function messageText(message: Message): string {
  let text = message.body?.content ?? message.snippet;
  if (message.body?.format === "html") {
    // Template content stays inert. Only its extracted text is rendered in the bubble.
    const template = document.createElement("template");
    template.innerHTML = text;
    const fragment = template.content;
    fragment.querySelectorAll("script,style,head,iframe,object,svg,.gmail_quote,blockquote[type='cite'],[hidden]").forEach((node) => node.remove());
    fragment.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
    fragment.querySelectorAll("p,div,li,tr,blockquote,h1,h2,h3,h4,h5,h6").forEach((node) => node.append("\n"));
    text = fragment.textContent ?? "";
  } else if (!message.body && text.includes("&")) {
    const entity = document.createElement("textarea");
    text = text.replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi, (value) => {
      entity.innerHTML = value;
      return entity.value;
    });
  }

  text = text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
  if (!message.body) return text.split(/\s+On\s+[^\n]{1,240}? wrote:\s*/i, 1)[0].trim();

  const quote = /^\s*(?:On [^\n]*(?:\n[^\n]+){0,3}?\bwrote:[\t ]*|[-_]{2,}\s*(?:Original Message|Forwarded message)\s*[-_]{2,}|From:[^\n]*\n\s*(?:Sent|Date):[^\n]*\n\s*(?:To|Subject):[^\n]*)$/im;
  const quoteStart = text.search(quote);
  const original = quoteStart >= 0 ? text.slice(0, quoteStart) : text;
  const cleaned = original.replace(/^[\t ]*>[^\n]*(?:\n|$)/gm, "").trim();
  const unwrapped: string[] = [];
  for (const line of cleaned.split("\n")) {
    const trimmed = line.trim();
    const prev = unwrapped[unwrapped.length - 1];
    if (prev && prev.length >= 55 && trimmed && !/^[-*•]\s|^\d+[.)]\s/.test(trimmed)) {
      unwrapped[unwrapped.length - 1] = `${prev} ${trimmed}`;
    } else {
      unwrapped.push(line);
    }
  }
  return unwrapped.join("\n").trim();
}
type MailPage = { recipient: string; messages: Message[]; cursor: string | null; canSend: boolean };
type ChatDraft = { data: { subject?: string; text: string; status: string } };

export function PitchContacts<T extends PitchRecord>({ records, headerLeft, onDetails, onBack, kind = "job" }: {
  records: T[];
  kind?: "job" | "candidate";
  headerLeft?: ReactNode;
  onDetails: (record: T) => void;
  onBack?: () => void;
  onMove?: (record: T) => Promise<void>;
  moveLabel?: string;
}) {
  const [selectedId, setSelectedId] = useState("");
  const [channel, setChannel] = useState<"mail" | "chat">("mail");
  const options = records.filter(({ kind: recordKind, data }) =>
    recordKind === kind && !data.removedByRecruiter && !data.retiredDiscoveryProvider &&
    (kind === "candidate" || (hasJobContact(data) && data.agencyRestrictionStatus !== "agency_restricted")),
  );
  const selected = options.find(({ id }) => id === selectedId) ?? options[0];
  const candidate = kind === "candidate";
  const contact = candidate ? "Candidate" : "Recruiter";
  const email = (candidate ? selected?.data.email || selected?.data.contactEmail : selected?.data.contactEmail || selected?.data.email)?.trim();
  const phoneNumber = (candidate
    ? selected?.data.phone || selected?.data.contactPhone || selected?.data.mobile
    : selected?.data.contactPhone || selected?.data.phone || selected?.data.mobile)?.trim();
  const whatsappDigits = phoneNumber?.replace(/\D/g, "") ?? "";
  const whatsappUrl = whatsappDigits ? `https://wa.me/${whatsappDigits}` : undefined;
  const profileUrl = whatsappUrl;

  return (
    <div className="pitch-contacts">
      {headerLeft && (
        <div className="pitch-contacts-top-tabs">
          {headerLeft}
        </div>
      )}
      <div className="intake-control-row pitch-contacts-toolbar">
        {onBack && (
          <button
            type="button"
            className="discovery-header-icon-btn"
            aria-label="Back to dashboard"
            title="Back to dashboard"
            onClick={onBack}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="discovery-header-icon-btn"
          aria-label={candidate ? "Candidate details" : "Job details"}
          title={candidate ? "Candidate details" : "Job details"}
          disabled={!selected}
          onClick={() => selected && onDetails(selected)}
        >
          <Info size={18} aria-hidden="true" />
        </button>
        <div className="agent-match-job-selector-wrap intake-job-selector">
          <select aria-label={candidate ? "Candidate" : "Job"} value={selected?.id ?? ""} disabled={!selected} onChange={(event) => setSelectedId(event.target.value)}>
            {!selected && <option value="">{candidate ? "No saved candidates" : "No jobs in Pitch"}</option>}
            {options.map(({ id, data }) => (
              <option key={id} value={id}>
                {candidate ? [data.name || "Unnamed candidate", data.title].filter(Boolean).join(" · ") : [data.title, data.company].filter(Boolean).join(" · ") || "Untitled job"}
              </option>
            ))}
          </select>
          <CaretDown size={14} weight="bold" className="agent-match-job-selector-caret" aria-hidden="true" />
        </div>
        <div className="pitch-contacts-actions">
          <button type="button" className={channel === "mail" ? "primary" : "secondary"}
            aria-pressed={channel === "mail"} disabled={!selected} onClick={() => setChannel("mail")}><Envelope />Mail</button>
          <button type="button" className={channel === "chat" ? "primary" : "secondary"}
            aria-pressed={channel === "chat"} disabled={!selected} onClick={() => setChannel("chat")}><ChatCircle />Chat</button>
        </div>
      </div>
      {selected && channel === "mail" && (email
        ? <PitchMail key={JSON.stringify([selected.id, email])} id={selected.id} email={email} title={selected.data.title} candidate={candidate} />
        : <p className="pitch-history muted" role="status">{contact} email address isn’t available.</p>)}
      {selected && channel === "chat" && (profileUrl
        ? <PitchChat key={selected.id} id={selected.id} profileUrl={profileUrl} phone={phoneNumber} candidate={candidate} />
        : <p className="pitch-history muted" role="status">{`${contact} phone number isn’t available for WhatsApp.`}</p>)}
    </div>
  );
}

const candidateMail = "Hello,\n\nI’m reaching out from Talentor. Would you be open to a brief conversation about the types of opportunities you’re interested in?\n\nBest regards,\nTalentor";
const candidateChat = "Hi, I’m with Talentor. Would you be open to a quick conversation about the types of roles you’re interested in?";

function PitchMail({ id, email, title, candidate }: { id: string; email: string; title?: string; candidate: boolean }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [bubbleSubjects, setBubbleSubjects] = useState<Record<string, string>>({});
  const requestedSubjects = useRef(new Set<string>());
  const [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState({ cursor: null as string | null, request: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [canSend, setCanSend] = useState(false);
  const [draftSubject, setSubject] = useState(candidate ? "Connecting with Talentor" : title ? `Recruitment support for ${title}` : "");
  const [draftBody, setDraftBody] = useState(candidate ? candidateMail : "");
  const [reply, setReply] = useState<{ id: string; subject: string; body: string } | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const subject = reply?.subject ?? draftSubject;
  const body = reply?.body ?? draftBody;
  const setBody = (value: string) => {
    if (reply) setReply({ ...reply, body: value });
    else setDraftBody(value);
  };
  const [draftLoading, setDraftLoading] = useState(!candidate);
  const [instruction, setInstruction] = useState("");
  const [revising, setRevising] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const messagesRef = useRef<HTMLDivElement>(null);
  const refresh = () => setPage((previous) => ({ cursor: null, request: previous.request + 1 }));
  const mailPath = `/pitch/contacts/${encodeURIComponent(id)}/mail`;
  const jobPath = `/discovery/jobs/${encodeURIComponent(id)}`;

  const rewritePath = candidate ? `${mailPath}/draft` : `${jobPath}/outreach-rewrite`;

  useEffect(() => {
    if (candidate) return;
    let active = true;
    setDraftLoading(true);
    void (async () => {
      const saved = await api(`${jobPath}/outreach-drafts/email`).catch(() => null);
      if (!active) return;
      const current = saved?.revisions?.[0]?.data;
      if (current) {
        if (current.subject) setSubject(current.subject);
        if (current.text) setDraftBody(current.text);
        return;
      }
      const generated = await api(`${jobPath}/outreach-draft`).catch(() => null);
      if (!active || !generated) return;
      if (generated.subject) setSubject(generated.subject);
      if (generated.email) setDraftBody(generated.email);
    })().finally(() => {
      if (active) setDraftLoading(false);
    });
    return () => { active = false; };
  }, [candidate, jobPath]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const query = page.cursor ? "?" + new URLSearchParams({ cursor: page.cursor }) : "";
    api(mailPath + query).then((result: MailPage) => {
      if (!active) return;
      setMessages((previous) => page.cursor
        ? [...previous, ...result.messages.filter((message) => !previous.some((item) => item.id === message.id))]
        : result.messages);
      setCursor(result.cursor);
      setCanSend(result.canSend);
    }).catch((err: Error) => {
      if (active) setError(err.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [mailPath, email, page]);

  useEffect(() => {
    const batch = messages
      .filter(({ id }) => !requestedSubjects.current.has(id))
      .slice(0, 15)
      .map((message) => ({ id: message.id, text: messageText(message).slice(0, 600).trim() }))
      .filter(({ text }) => Boolean(text));
    if (!batch.length) return;
    batch.forEach(({ id }) => requestedSubjects.current.add(id));
    api(`${mailPath}/subjects`, "POST", { messages: batch })
      .then(({ subjects }: { subjects: Record<string, string> }) => {
        setBubbleSubjects((previous) => ({ ...previous, ...subjects }));
      })
      .catch(() => batch.forEach(({ id }) => requestedSubjects.current.delete(id)));
  }, [mailPath, messages]);

  async function draftReply(message: Message, original: string) {
    if (revising || sending) return;
    const subject = message.subject === "(No subject)" ? "Re:" : /^re\s*:/i.test(message.subject) ? message.subject : `Re: ${message.subject}`;
    setReply({ id: message.id, subject, body: "" });
    setInstruction("");
    setSendError("");
    composer.current?.scrollIntoView({ block: "nearest" });
    if (!original.trim()) {
      composer.current?.focus();
      return;
    }
    setRevising(true);
    try {
      const text = original
        .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "[email address]")
        .replace(/(?:\+?\d[\s().-]*){9,}/g, "[number]")
        .slice(0, 6000);
      const result = await api(rewritePath, "POST", {
        medium: "email",
        text,
        instruction: message.direction === "received"
          ? `Write a concise, professional reply from Talentor to the ${candidate ? "candidate" : "recruiter"} who wrote the supplied email. Acknowledge their latest point and ask a follow-up only if needed. Do not rewrite or quote their email. Return the reply body only.`
          : "Write a concise, professional follow-up from Talentor to the recipient of this earlier email. Do not imply they replied. Return only the follow-up body.",
      });
      if (!result?.text) throw new Error("Gemini returned no reply draft.");
      setReply((current) => current?.id === message.id ? { ...current, body: result.text } : current);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Could not generate a reply. You can write it here.");
    } finally {
      setRevising(false);
    }
  }

  async function reviseDraft() {
    if (revising || !body.trim() || !instruction.trim()) return;
    setRevising(true);
    setSendError("");
    try {
      const result = await api(rewritePath, "POST", {
        medium: "email",
        text: body,
        instruction,
      });
      if (result?.text) setBody(result.text);
      setInstruction("");
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Could not revise draft.");
    } finally {
      setRevising(false);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || revising || !canSend || !draftReady) return;
    setSending(true);
    setSendError("");
    try {
      await api(mailPath, "POST", { subject, body, recipient: email, replyToId: reply?.id });
      if (reply) setReply(null);
      else setDraftBody("");
      refresh();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Gmail could not confirm delivery.");
    } finally {
      setSending(false);
    }
  }

  const draftReady = Boolean(subject.trim() && body.trim());
  const orderedMessages = [...messages].sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0));

  useEffect(() => {
    if (loading || page.cursor || !orderedMessages.length) return;
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [loading, page.cursor, orderedMessages.length]);

  return (
    <section className="pitch-history pitch-mail-thread" aria-label="Gmail conversation">
      <header className="pitch-mail-header">
        <div className="pitch-mail-meta">
          <div className="pitch-mail-meta-row">
            <span className="pitch-mail-meta-label">To :</span>
            <span className="pitch-mail-to-value">{email}</span>
          </div>
        </div>
        <button
          type="button"
          className="pitch-mail-refresh-btn"
          aria-label="Refresh mail"
          title="Refresh mail"
          disabled={loading}
          onClick={refresh}
        >
          <ArrowsClockwise size={18} aria-hidden="true" />
        </button>
      </header>

      <div ref={messagesRef} className="pitch-mail-messages" aria-label="Mail history">
        {loading && <p role="status" className="muted">Loading Gmail history…</p>}
        {!loading && !orderedMessages.length && !cursor && (
          <p className="muted pitch-mail-empty" role="status">There is no history</p>
        )}
        {!error && cursor && <button type="button" className="secondary" disabled={loading} onClick={() => setPage({ cursor, request: 0 })}>Load more</button>}
        {orderedMessages.length > 0 && <ul className="pitch-history-list">
          {orderedMessages.map((message) => {
            const text = messageText(message);
            return <li key={message.id} data-direction={message.direction}>
              <div>
                <a href={`https://mail.google.com/mail/#all/${encodeURIComponent(message.threadId)}`} target="_blank" rel="noreferrer">
                  <strong title={message.subject}>{bubbleSubjects[message.id] ?? message.subject}</strong>
                </a>
                <small>{message.direction === "sent" ? "Sent" : "Received"}{message.sentAt ? " · " + new Date(message.sentAt).toLocaleString() : ""}</small>
              </div>
              {text && <p>{text}</p>}
              {message.direction === "received" && (
                <button type="button" className="secondary pitch-mail-reply" disabled={revising || sending} onClick={() => void draftReply(message, text)}>
                  <ArrowBendUpLeft size={13} aria-hidden="true" />Reply
                </button>
              )}
            </li>;
          })}
        </ul>}
      </div>

      <form className="pitch-mail-compose" aria-label="Mail draft" onSubmit={send}>
        {reply && <div className="pitch-mail-reply-status">
          <span role="status">{revising ? "Gemini is drafting a reply…" : "Replying in the original Gmail thread"}</span>
          <button type="button" className="secondary" disabled={revising || sending} onClick={() => { setReply(null); setInstruction(""); setSendError(""); }}>Cancel reply</button>
        </div>}
        <textarea
          ref={composer}
          aria-label="Mail draft"
          required
          rows={3}
          maxLength={8000}
          disabled={reply ? revising || sending : draftLoading || sending}
          placeholder={reply ? "Write your reply…" : draftLoading ? "Preparing email draft…" : "Write your email…"}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <div className="pitch-mail-footer">
          <div className="pitch-mail-ai-bar">
            <input
              type="text"
              aria-label="Ask Gemini to revise the email draft"
              maxLength={800}
              placeholder="Ask Gemini to shorten it, change the tone, or rewrite…"
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void reviseDraft();
                }
              }}
            />
            <button
              type="button"
              className="secondary"
              disabled={draftLoading || revising || !body.trim() || !instruction.trim()}
              onClick={() => void reviseDraft()}
            >
              {revising ? "Revising…" : "Ask Gemini"}
            </button>
          </div>
          <div className="pitch-mail-send-actions">
            {!canSend && !loading && !error && <small className="muted">Sending is unavailable in this environment.</small>}
            <button type="submit" className="primary" disabled={!canSend || !draftReady || sending || revising}>
              <PaperPlaneTilt aria-hidden="true" />{sending ? "Sending…" : reply ? "Send reply" : "Send mail"}
            </button>
          </div>
        </div>
        {sendError && (
          <div className="pitch-mail-status-row">
            <p role="alert">{sendError}</p>
          </div>
        )}
      </form>
    </section>
  );
}

function PitchChat({ id, profileUrl, phone, candidate }: { id: string; profileUrl: string; phone?: string; candidate: boolean }) {
  const [revisions, setRevisions] = useState<ChatDraft[]>([]);
  const [waMessages, setWaMessages] = useState<Array<{ id: string; direction: "sent" | "received"; text: string; sentAt: number }>>([]);
  const [waStatus, setWaStatus] = useState<WhatsAppLinkStatus | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [loading, setLoading] = useState(!candidate);
  const [draftLoading, setDraftLoading] = useState(!candidate);
  const [sending, setSending] = useState(false);
  const [body, setBody] = useState(candidate ? candidateChat : "");
  const [instruction, setInstruction] = useState("");
  const [revising, setRevising] = useState(false);
  const [error, setError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const messagesRef = useRef<HTMLDivElement>(null);
  const jobPath = `/discovery/jobs/${encodeURIComponent(id)}`;

  const rewritePath = candidate ? `/pitch/contacts/${encodeURIComponent(id)}/mail/draft` : `${jobPath}/outreach-rewrite`;

  useEffect(() => {
    if (!phone) return;
    let active = true;
    const loadWhatsApp = async () => {
      try {
        const res = await api(`/whatsapp/messages?phone=${encodeURIComponent(phone)}`);
        if (!active || !res) return;
        setWaStatus({
          status: res.status ?? "disconnected",
          qrDataUrl: res.qrDataUrl ?? null,
          phone: res.phone ?? null,
          name: res.name ?? null,
          lastError: res.lastError ?? null,
        });
        if (Array.isArray(res.messages)) {
          setWaMessages(res.messages);
        }
      } catch {
        // ignore transient poll failures
      }
    };
    void loadWhatsApp();
    const timer = window.setInterval(() => {
      void loadWhatsApp();
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [phone, refreshTick]);

  useEffect(() => {
    if (candidate) return;
    let active = true;
    setLoading(true);
    setDraftLoading(true);
    setError("");
    void (async () => {
      const saved = await api(`${jobPath}/outreach-drafts/chat`).catch(() => null);
      if (!active) return;
      const list: ChatDraft[] = Array.isArray(saved?.revisions) ? saved.revisions : [];
      setRevisions(list);
      const current = list[0]?.data;
      if (current?.text) {
        setBody((prev) => prev || current.text);
        return;
      }
      const generated = await api(`${jobPath}/outreach-draft`).catch(() => null);
      if (!active || !generated) return;
      if (generated.chat) setBody((prev) => prev || generated.chat);
    })().catch((err: Error) => {
      if (active) setError(err instanceof ApiError && err.status === 404 ? "Chat drafts are unavailable in this environment." : err.message);
    }).finally(() => {
      if (active) {
        setLoading(false);
        setDraftLoading(false);
      }
    });
    return () => { active = false; };
  }, [candidate, jobPath, refreshTick]);

  const chatBubbles = [
    ...revisions
      .filter((item) => item.data.status === "Sent")
      .map((item, idx) => ({ id: `rev-${idx}`, direction: "sent" as const, text: item.data.text, sentAt: null as number | null })),
    ...waMessages,
  ];

  useEffect(() => {
    const el = messagesRef.current;
    if (el && chatBubbles.length) el.scrollTop = el.scrollHeight;
  }, [chatBubbles.length]);

  async function reviseDraft() {
    if (revising || !body.trim() || !instruction.trim()) return;
    setRevising(true);
    setError("");
    try {
      const result = await api(rewritePath, "POST", {
        medium: "chat",
        text: body,
        instruction,
      });
      if (result?.text) setBody(result.text);
      setInstruction("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revise draft.");
    } finally {
      setRevising(false);
    }
  }

  async function sendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (!text || revising || sending) return;
    if (!phone) {
      setError("Recipient phone number is required.");
      return;
    }
    if (waStatus?.status !== "connected") {
      setLinkModalOpen(true);
      setError("Link your WhatsApp via QR scan first to send directly from your number.");
      return;
    }
    setSending(true);
    setError("");
    try {
      const res = await api("/whatsapp/send", "POST", { phone, text });
      if (res?.message) {
        setWaMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
        );
      } else {
        setWaMessages((prev) => [...prev, { id: `sent-${Date.now()}`, direction: "sent", text, sentAt: Date.now() }]);
      }
      setBody("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send WhatsApp message.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="pitch-history pitch-mail-thread" aria-label="Chat">
      <WhatsAppLinkModal
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        onStatusChange={(next) => {
          setWaStatus(next);
          if (next.status === "connected") setError("");
        }}
      />
      <header className="pitch-mail-header">
        <div className="pitch-mail-meta">
          <div className="pitch-mail-meta-row">
            <span className="pitch-mail-meta-label">From :</span>
            {waStatus?.status === "connected" ? (
              <span className="pitch-mail-to-value">
                WhatsApp · {waStatus.phone || "Linked device"}{waStatus.name ? ` (${waStatus.name})` : ""}
              </span>
            ) : (
              <button
                type="button"
                className="secondary"
                style={{ padding: "4px 10px", fontSize: "12px", display: "inline-flex", alignItems: "center", gap: "6px" }}
                onClick={() => setLinkModalOpen(true)}
              >
                <QrCode size={14} aria-hidden="true" />
                Link WhatsApp (QR)
              </button>
            )}
          </div>
          <div className="pitch-mail-meta-row">
            <span className="pitch-mail-meta-label">To :</span>
            <span className="pitch-mail-to-value">
              {phone ? `WhatsApp · ${phone}` : profileUrl}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="pitch-mail-refresh-btn"
          aria-label="Refresh chat"
          title="Refresh chat"
          disabled={loading}
          onClick={() => setRefreshTick((n) => n + 1)}
        >
          <ArrowsClockwise size={18} aria-hidden="true" />
        </button>
      </header>

      <div ref={messagesRef} className="pitch-mail-messages" aria-label="Chat history">
        {loading && <p role="status" className="muted">Loading chat…</p>}
        {!loading && !chatBubbles.length && <p className="muted">No chat messages yet.</p>}
        {chatBubbles.length > 0 && (
          <ul className="pitch-history-list">
            {chatBubbles.map((item) => (
              <li key={item.id} data-direction={item.direction}>
                <div>
                  <strong>{item.direction === "received" ? "Received" : "Sent"}</strong>
                  <small>{item.sentAt ? new Date(item.sentAt).toLocaleString() : ""}</small>
                </div>
                <p>{item.text}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form className="pitch-mail-compose" aria-label="Chat draft" onSubmit={sendChat}>
        <textarea
          aria-label="Chat draft"
          required
          rows={3}
          maxLength={8000}
          disabled={draftLoading}
          placeholder={draftLoading ? "Preparing chat draft…" : "Write your message…"}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <div className="pitch-mail-footer">
          <div className="pitch-mail-ai-bar">
            <input
              type="text"
              aria-label="Ask Gemini to revise the chat draft"
              maxLength={800}
              placeholder="Ask Gemini to shorten it, change the tone, or rewrite…"
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void reviseDraft();
                }
              }}
            />
            <button
              type="button"
              className="secondary"
              disabled={draftLoading || revising || !body.trim() || !instruction.trim()}
              onClick={() => void reviseDraft()}
            >
              {revising ? "Revising…" : "Ask Gemini"}
            </button>
          </div>
          <div className="pitch-mail-send-actions">
            <button type="submit" className="primary" disabled={draftLoading || revising || !body.trim()}>
              <PaperPlaneTilt aria-hidden="true" />Send chat
            </button>
          </div>
        </div>
        {error && (
          <div className="pitch-mail-status-row">
            <p role="alert">{error}</p>
          </div>
        )}
      </form>
    </section>
  );
}
