import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Broadcast,
  Pause,
  WarningCircle,
  ArrowRight,
  ArrowsClockwise,
  Crown,
  Briefcase,
  MagnifyingGlass,
  Plus,
  ArrowSquareOut,
  CheckSquare,
  Check,
  X,
  CaretDown,
  CaretUp,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import "./discovery.css";

type Props = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  user: any;
  navigate: (page: string) => void;
  onCreateMandateFromJob?: (job: any) => void;
};

const EXECUTIVE_PRESETS = [
  { label: "👑 C-Suite / CXO", slug: "chief-executive-officer", title: "C-Suite & CXO Roles" },
  { label: "👔 Managing Director", slug: "managing-director", title: "Managing Director" },
  { label: "📈 VP & SVP", slug: "vice-president", title: "Vice President & SVP" },
  { label: "💻 Head of Engineering", slug: "head-of-engineering", title: "Head of Engineering" },
  { label: "💼 Chief Financial Officer", slug: "chief-financial-officer", title: "Chief Financial Officer" },
  { label: "🚀 Head of Product", slug: "head-of-product", title: "Head of Product" },
  { label: "🌐 Partner / Principal", slug: "partner", title: "Partner & Principal" },
  { label: "🛡️ General Manager", slug: "general-manager", title: "General Manager / Country Head" },
];

export function isExecutiveTitle(title: string, category?: string) {
  const text = `${title || ""} ${category || ""}`.toLowerCase();
  return (
    /\b(chief|cxo|ceo|cto|cfo|coo|cpo|cmo|cro|cio|ciso|vp|svp|evp|director|managing director|head of|lead|partner|principal|general manager|president)\b/i.test(
      text,
    ) ||
    text.includes("executive") ||
    text.includes("leadership")
  );
}

export function getExecutiveTierBadge(title: string) {
  const t = (title || "").toLowerCase();
  if (/\b(chief|cxo|ceo|cto|cfo|coo|cpo|cmo|cro|cio|ciso|president)\b/i.test(t)) {
    return { label: "C-Suite / CXO", color: "#f59e0b", bg: "rgba(245, 158, 11, 0.15)" };
  }
  if (/\b(managing director|country manager|general manager)\b/i.test(t)) {
    return { label: "Managing Director", color: "#10b981", bg: "rgba(16, 185, 129, 0.15)" };
  }
  if (/\b(vp|svp|evp|vice president)\b/i.test(t)) {
    return { label: "VP & SVP", color: "#3b82f6", bg: "rgba(59, 130, 246, 0.15)" };
  }
  if (/\b(head of|partner|principal|director)\b/i.test(t)) {
    return { label: "Leadership & Director", color: "#8b5cf6", bg: "rgba(139, 92, 246, 0.15)" };
  }
  return { label: "Executive Role", color: "#14b8a6", bg: "rgba(20, 184, 166, 0.15)" };
}

export function ExecutiveDiscoveryBox({
  api,
  user,
  navigate,
  onCreateMandateFromJob,
}: Props) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);

  // Custom search form inputs
  const [searchQuery, setSearchQuery] = useState("");
  const [searchProvider, setSearchProvider] = useState("jsearch");

  // Review modal state
  const [selectedProposal, setSelectedProposal] = useState<any>(null);
  const [draftJob, setDraftJob] = useState<any>(null);

  const fetchDiscovery = async () => {
    try {
      const d = await api("/discovery?executive=true");
      setData(d);
      setLoading(false);
    } catch {
      // Retain state
    }
  };

  useEffect(() => {
    let active = true;
    void fetchDiscovery();
    const timer = setInterval(() => {
      if (!document.hidden && active) void fetchDiscovery();
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api]);

  const monitor = data?.monitor;
  const sources = data?.sources || [];
  const proposals = data?.proposals || [];
  const workerOnline = !!data?.workerOnline;
  const executivePending = data?.executivePending || proposals.filter((p: any) => isExecutiveTitle(p.data?.title)).length;

  const activeSource = sources.find(
    (s: any) => s.lease_until && new Date(s.lease_until).getTime() > Date.now(),
  );
  const live = !!activeSource && workerOnline;

  const handleQueueExecutiveScan = async (slugToUse?: string) => {
    const slug = (slugToUse || searchQuery || "chief-executive-officer")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9_-]/g, "-");

    setBusy(true);
    setStatusMessage("");

    try {
      // Check if source exists
      const existing = sources.find(
        (s: any) => s.provider === searchProvider && s.board.toLowerCase() === slug,
      );

      if (existing) {
        // Trigger scan immediately
        await api(`/discovery/sources/${existing.id}`, "PATCH", {
          enabled: true,
          scanNow: true,
        });
        setStatusMessage(`Executive scan queued for "${slug}" across Singapore!`);
      } else {
        // Create new source and trigger scan
        const added = await api("/discovery/sources", "POST", {
          provider: searchProvider,
          board: slug,
        });
        if (added?.id) {
          await api(`/discovery/sources/${added.id}`, "PATCH", {
            scanNow: true,
          });
        }
        setStatusMessage(`Added and queued executive scan for "${slug}" across Singapore!`);
      }
      await fetchDiscovery();
    } catch (err: any) {
      setStatusMessage(err.message || "Could not queue executive scan");
    } finally {
      setBusy(false);
    }
  };

  const handleApplyPreset = (preset: (typeof EXECUTIVE_PRESETS)[0]) => {
    setSelectedPreset(preset.slug);
    setSearchQuery(preset.slug);
    void handleQueueExecutiveScan(preset.slug);
  };

  let statusClass = "scheduled";
  let badgeText = "Executive search active";
  let title = "Singapore Executive & Leadership Discovery";
  let detail = "Monitoring public boards & multi-platform aggregators specifically for C-Suite, VP, Managing Director & Head of vacancies";

  if (loading && !data) {
    statusClass = "loading";
    badgeText = "Connecting…";
    title = "Executive discovery agent";
    detail = "Loading executive board schedules & leadership search telemetry…";
  } else if (!monitor?.enabled) {
    statusClass = "paused";
    badgeText = "Schedule paused";
    title = "Executive discovery monitor is paused";
    detail = `${sources.length} board${sources.length === 1 ? "" : "s"} configured · ${executivePending} executive role${executivePending === 1 ? "" : "s"} awaiting review`;
  } else if (!workerOnline) {
    statusClass = "offline";
    badgeText = "Worker standby";
    title = "Executive scanner awaiting background worker";
    detail = "Executive scans resume automatically when background worker connects";
  } else if (live) {
    statusClass = "active";
    badgeText = "Live executive scan";
    title = `Scanning ${activeSource.company_name} (${activeSource.provider})`;
    detail = `${
      activeSource.scan_phase === "validating"
        ? "Filtering Singapore executive criteria & deduplicating postings"
        : "Fetching senior leadership vacancies via official API"
    } · ${executivePending} executive roles awaiting review`;
  } else {
    statusClass = "scheduled";
    title = "Singapore Executive & Leadership Discovery";
    detail = `${executivePending} executive ${executivePending === 1 ? "vacancy" : "vacancies"} awaiting review · Ready to link to active Search Mandates`;
  }

  // Filter proposals to executive roles
  const executiveProposals = proposals.filter((p: any) =>
    isExecutiveTitle(p.data?.title, p.data?.category),
  );

  return (
    <div className="executive-discovery-container">
      {/* Action panel showcase card matching Dashboard size & styling */}
      <section
        className={`panel action-panel discovery-dashboard-card executive-discovery-card ${statusClass}`}
        aria-label="Executive job discovery status"
      >
        <div className={`action-icon executive-icon ${live ? "active-scanner" : ""}`}>
          {live ? (
            <Broadcast size={24} weight="bold" />
          ) : (
            <Crown size={24} weight="bold" />
          )}
        </div>
        <div className="discovery-dashboard-info">
          <div className="discovery-dashboard-eyebrow-row">
            <span className="eyebrow" style={{ color: "#f59e0b" }}>
              EXECUTIVE SEARCH DISCOVERY AGENT
            </span>
            <span className={`discovery-badge ${statusClass}`}>
              <span className={`pulse-indicator ${live ? "active" : ""}`} />
              {badgeText}
            </span>
            {executivePending > 0 && (
              <span className="discovery-badge scheduled" style={{ color: "#f59e0b", borderColor: "rgba(245, 158, 11, 0.3)" }}>
                {executivePending} Executive Roles
              </span>
            )}
          </div>
          <h2>{title}</h2>
          <p>{detail}</p>
        </div>
        <div className="executive-card-actions" style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          <button
            className="secondary discovery-dashboard-btn"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            style={{ display: "inline-flex", alignItems: "center", gap: "7px" }}
          >
            <SlidersHorizontal size={17} weight="bold" />
            <span>{expanded ? "Hide Executive Studio" : "Executive Search Studio"}</span>
            {expanded ? <CaretUp size={14} /> : <CaretDown size={14} />}
          </button>
        </div>
      </section>

      {/* Expandable Executive Studio */}
      {expanded && (
        <section className="panel discovery-panel discovery-box executive-studio-box">
          <div className="executive-studio-header">
            <div>
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px", margin: "0 0 6px 0", fontSize: "16px" }}>
                <Crown size={20} color="#f59e0b" weight="bold" />
                Target Executive & Leadership Searches
              </h3>
              <p className="muted" style={{ margin: 0, fontSize: "12px" }}>
                Select an executive preset or enter a specialized C-Suite / leadership title to scan Singapore postings across LinkedIn, Indeed, Glassdoor, ZipRecruiter & public ATS boards.
              </p>
            </div>
            {statusMessage && (
              <div className="success" style={{ padding: "6px 12px", fontSize: "12px", margin: 0 }}>
                {statusMessage}
              </div>
            )}
          </div>

          {/* Quick Executive Presets */}
          <div className="executive-presets-section" style={{ marginTop: "16px" }}>
            <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: "8px" }}>
              Quick Executive Presets (Click to Scan):
            </span>
            <div className="executive-presets-grid" style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              {EXECUTIVE_PRESETS.map((p) => {
                const isActive = selectedPreset === p.slug;
                return (
                  <button
                    key={p.slug}
                    type="button"
                    disabled={busy}
                    className={`executive-preset-chip ${isActive ? "active" : ""}`}
                    onClick={() => handleApplyPreset(p)}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Executive Search Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleQueueExecutiveScan();
            }}
            style={{ marginTop: "20px" }}
          >
            <div className="record-form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
              <label>
                Search Platform
                <select
                  value={searchProvider}
                  onChange={(e) => setSearchProvider(e.target.value)}
                  disabled={busy}
                >
                  <option value="jsearch">
                    Multi-Platform Aggregator (LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice)
                  </option>
                  <option value="serpapi">
                    Google Jobs via SerpAPI (All major platforms)
                  </option>
                  <option value="jooble">
                    Jooble (Singapore & Global vacancies)
                  </option>
                  <option value="greenhouse">Greenhouse public board</option>
                  <option value="lever">Lever public board</option>
                  <option value="ashby">Ashby public board</option>
                </select>
              </label>
              <label>
                Executive Role or Keyword
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  disabled={busy}
                  placeholder="e.g. chief-technology-officer, managing-director, or vp-sales"
                  required
                />
                <small className="muted">
                  Executive search identifier (e.g. "chief-executive-officer" or ATS board slug).
                </small>
              </label>
            </div>
            <div style={{ marginTop: "14px", display: "flex", gap: "10px", alignItems: "center" }}>
              <button type="submit" className="discovery-submit-btn" disabled={busy}>
                <ArrowsClockwise size={16} weight="bold" />
                <span>{busy ? "Queueing Scan…" : "Queue Executive Scan Now"}</span>
              </button>
              <button
                type="button"
                className="discovery-btn btn-cancel"
                onClick={() => navigate("Job Discovery")}
              >
                <span>Open Full Job Discovery</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </form>

          {/* Discovered Executive Roles */}
          <div className="executive-proposals-container" style={{ marginTop: "28px", borderTop: "1px solid var(--line)", paddingTop: "20px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <h4 style={{ margin: 0, fontSize: "15px", display: "flex", alignItems: "center", gap: "8px" }}>
                <CheckSquare size={18} color="#14b8a6" weight="bold" />
                Discovered Executive Vacancies Awaiting Review
                <span className="discovery-count-badge pending" style={{ marginLeft: "6px" }}>
                  {executiveProposals.length} ready
                </span>
              </h4>
            </div>

            {executiveProposals.length === 0 ? (
              <p className="muted" style={{ padding: "12px 0" }}>
                No executive vacancies currently awaiting review. Click any executive preset above (e.g. 👑 C-Suite / CXO, 👔 Managing Director, 📈 VP & SVP) or enter an executive title to scan Singapore public postings now.
              </p>
            ) : (
              <div className="discovery-horizontal-list">
                {executiveProposals.map((p: any) => {
                  const badge = getExecutiveTierBadge(p.data.title);
                  return (
                    <article key={p.id} className="discovery-horizontal-row">
                      <div className="discovery-row-main">
                        <div className="discovery-row-title-line">
                          <strong className="discovery-row-title">{p.data.title}</strong>
                          <span
                            className="discovery-tag-pending"
                            style={{
                              background: badge.bg,
                              color: badge.color,
                              borderColor: badge.color,
                            }}
                          >
                            {badge.label}
                          </span>
                          {p.data.salary && p.data.salary !== "Not published" && (
                            <span className="discovery-salary-badge">
                              💰 {p.data.salary}
                            </span>
                          )}
                        </div>
                        <div className="discovery-row-sub">
                          <strong>{p.data.company}</strong>
                          <span>·</span>
                          <span>{p.data.location}</span>
                        </div>
                      </div>

                      <div className="discovery-row-meta">
                        <span>Retrieved</span>
                        <strong>{new Date(p.retrieved_at).toLocaleString()}</strong>
                      </div>

                      <div className="discovery-row-actions">
                        <a
                          href={p.data.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="discovery-btn btn-source-link"
                          title="Open original job posting"
                        >
                          <span>Original post</span>
                          <ArrowSquareOut size={14} weight="bold" />
                        </a>
                        <button
                          type="button"
                          className="discovery-btn btn-review-job"
                          onClick={() => {
                            setSelectedProposal(p);
                            setDraftJob({
                              ...p.data,
                              requirements: Array.isArray(p.data?.requirements)
                                ? p.data.requirements
                                : [],
                            });
                          }}
                        >
                          <CheckSquare size={14} weight="bold" />
                          <span>Review</span>
                        </button>
                        {onCreateMandateFromJob && (
                          <button
                            type="button"
                            className="discovery-btn btn-resume"
                            title="Turn this executive role into a new Search Mandate brief"
                            onClick={() => onCreateMandateFromJob(p.data)}
                          >
                            <Plus size={14} weight="bold" />
                            <span>New Mandate</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Modal Executive Job Review Dialog */}
          {selectedProposal && draftJob && typeof document !== "undefined" &&
            createPortal(
              <div
                className="modal-backdrop"
                onClick={() => setSelectedProposal(null)}
                style={{
                  position: "fixed",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  width: "100vw",
                  height: "100vh",
                  zIndex: 99999,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(10, 25, 20, 0.75)",
                  backdropFilter: "blur(6px)",
                  WebkitBackdropFilter: "blur(6px)",
                  padding: "20px",
                  boxSizing: "border-box",
                }}
              >
                <section
                  className="modal"
                  role="dialog"
                  aria-modal="true"
                  aria-label={"Review Executive Job: " + selectedProposal.data.title}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    maxWidth: "760px",
                    width: "100%",
                    maxHeight: "90vh",
                    overflowY: "auto",
                    boxShadow: "0 25px 70px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.1)",
                    borderRadius: "16px",
                  }}
                >
                  <header style={{ marginBottom: "20px" }}>
                    <h2 style={{ fontSize: "18px", margin: 0, fontWeight: 700 }}>
                      Review Executive Job: {selectedProposal.data.title}
                    </h2>
                    <button
                      className="icon-button"
                      aria-label="Close dialog"
                      type="button"
                      onClick={() => setSelectedProposal(null)}
                    >
                      <X size={22} />
                    </button>
                  </header>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void (async () => {
                        setBusy(true);
                        try {
                          await api(
                            `/discovery/proposals/${selectedProposal.id}/review`,
                            "POST",
                            { decision: "approved", job: draftJob },
                          );
                          setSelectedProposal(null);
                          await fetchDiscovery();
                        } catch (err: any) {
                          setStatusMessage(err.message || "Failed to approve job");
                        } finally {
                          setBusy(false);
                        }
                      })();
                    }}
                  >
                    <div className="record-form-grid">
                      {[
                        "title",
                        "company",
                        "category",
                        "location",
                        "salary",
                        "employmentType",
                      ].map((k) => (
                        <label key={k}>
                          {k.replace(/([A-Z])/g, " $1").toLowerCase()}
                          <input
                            value={draftJob[k] || ""}
                            onChange={(e) =>
                              setDraftJob({ ...draftJob, [k]: e.target.value })
                            }
                            required={["title", "company", "location"].includes(k)}
                          />
                        </label>
                      ))}
                    </div>
                    <label>
                      Executive Description
                      <textarea
                        rows={5}
                        value={draftJob.description || ""}
                        onChange={(e) =>
                          setDraftJob({ ...draftJob, description: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Key Competencies & Requirements (one per line)
                      <textarea
                        rows={4}
                        value={
                          Array.isArray(draftJob.requirements)
                            ? draftJob.requirements.join("\n")
                            : ""
                        }
                        onChange={(e) =>
                          setDraftJob({
                            ...draftJob,
                            requirements: e.target.value.split("\n"),
                          })
                        }
                      />
                    </label>
                    <div className="discovery-item-actions review-form-actions">
                      <button
                        type="submit"
                        className="discovery-submit-btn"
                        disabled={busy}
                      >
                        <Check size={16} weight="bold" />
                        <span>Approve & Add to Recruitment</span>
                      </button>
                      {onCreateMandateFromJob && (
                        <button
                          type="button"
                          className="discovery-btn btn-resume"
                          onClick={() => {
                            onCreateMandateFromJob(draftJob);
                            setSelectedProposal(null);
                          }}
                        >
                          <Plus size={16} weight="bold" />
                          <span>Create Search Mandate Brief</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="discovery-btn btn-reject"
                        disabled={busy}
                        onClick={() =>
                          void (async () => {
                            setBusy(true);
                            try {
                              await api(
                                `/discovery/proposals/${selectedProposal.id}/review`,
                                "POST",
                                { decision: "rejected" },
                              );
                              setSelectedProposal(null);
                              await fetchDiscovery();
                            } finally {
                              setBusy(false);
                            }
                          })()
                        }
                      >
                        <X size={16} weight="bold" />
                        <span>Reject Posting</span>
                      </button>
                      <button
                        type="button"
                        className="discovery-btn btn-cancel"
                        onClick={() => setSelectedProposal(null)}
                      >
                        <span>Cancel</span>
                      </button>
                    </div>
                  </form>
                </section>
              </div>,
              document.body,
            )}
        </section>
      )}
    </div>
  );
}
