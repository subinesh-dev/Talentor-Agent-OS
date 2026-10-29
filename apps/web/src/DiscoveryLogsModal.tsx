import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  X,
  ClockCounterClockwise,
  MagnifyingGlass,
} from "@phosphor-icons/react";

const ACTION_LABELS: Record<string, string> = {
  "discovery.scan_started": "Scan started",
  "discovery.scanned": "Scan completed",
  "discovery.scan_failed": "Scan failed",
  "discovery.approved": "Job approved",
  "discovery.rejected": "Job rejected",
  "discovery.configured": "Schedule updated",
  "discovery.source_added": "Source added",
  "discovery.starter_sources_added": "Starter sources configured",
  "discovery.source_changed": "Source updated",
};

const formatTime = (v?: string) => {
  if (!v) return "Not yet";
  try {
    return new Date(v).toLocaleString();
  } catch {
    return v;
  }
};

export function DiscoveryLogsModal({
  activity,
  onClose,
}: {
  activity: any[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "scans" | "sources" | "reviews">("all");
  const modalRef = useRef<HTMLElement>(null);

  // Keyboard accessibility: Escape to close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const filteredLogs = (activity || []).filter((item: any) => {
    // Action category filter
    if (filter === "scans") {
      if (!item.action?.includes("scan")) return false;
    } else if (filter === "sources") {
      if (!item.action?.includes("source") && !item.action?.includes("configured")) return false;
    } else if (filter === "reviews") {
      if (!item.action?.includes("approved") && !item.action?.includes("rejected")) return false;
    }

    // Query filter
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    const actionLabel = (ACTION_LABELS[item.action] || item.action || "").toLowerCase();
    const company = (item.company_name || "").toLowerCase();
    const detail = (item.detail || "").toLowerCase();
    const provider = (item.provider || "").toLowerCase();
    return (
      actionLabel.includes(q) ||
      company.includes(q) ||
      detail.includes(q) ||
      provider.includes(q)
    );
  });

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="modal-backdrop discovery-logs-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <section
        ref={modalRef}
        className="modal discovery-logs-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Discovery search logs"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="discovery-logs-modal-header">
          <div className="discovery-logs-modal-title">
            <div className="discovery-logs-modal-icon-badge">
              <ClockCounterClockwise size={22} weight="bold" />
            </div>
            <div>
              <h2>Search logs</h2>
              <p className="muted">
                Recent automated public job scans and discovery operations · {activity?.length || 0} events recorded
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>

        {/* Search and Filters toolbar */}
        <div className="discovery-logs-toolbar">
          <div className="discovery-logs-search-wrapper">
            <MagnifyingGlass size={16} className="discovery-logs-search-icon" />
            <input
              type="search"
              aria-label="Filter discovery logs"
              placeholder="Search logs by keyword, employer, action..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="discovery-logs-search-input"
            />
            {query && (
              <button
                type="button"
                className="discovery-logs-clear-search"
                onClick={() => setQuery("")}
                aria-label="Clear filter"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <div className="discovery-logs-filter-chips" role="group" aria-label="Filter logs by category">
            <button
              type="button"
              className={`discovery-logs-chip ${filter === "all" ? "active" : ""}`}
              onClick={() => setFilter("all")}
            >
              All ({activity?.length || 0})
            </button>
            <button
              type="button"
              className={`discovery-logs-chip ${filter === "scans" ? "active" : ""}`}
              onClick={() => setFilter("scans")}
            >
              Scans
            </button>
            <button
              type="button"
              className={`discovery-logs-chip ${filter === "sources" ? "active" : ""}`}
              onClick={() => setFilter("sources")}
            >
              Sources & Schedule
            </button>
            <button
              type="button"
              className={`discovery-logs-chip ${filter === "reviews" ? "active" : ""}`}
              onClick={() => setFilter("reviews")}
            >
              Reviews
            </button>
          </div>
        </div>

        {/* Logs list content */}
        <div className="discovery-logs-list-container">
          {filteredLogs.length > 0 ? (
            <ol className="discovery-logs-timeline">
              {filteredLogs.map((event: any) => {
                const actionText = ACTION_LABELS[event.action] || event.action || "Discovery activity";
                const isSuccess = event.action === "discovery.scanned" || event.action === "discovery.approved";
                const isScanStarted = event.action === "discovery.scan_started";
                const isFailed = event.action === "discovery.scan_failed" || event.action === "discovery.rejected";
                const isConfig = event.action?.includes("configured") || event.action?.includes("source");

                let badgeClass = "badge-neutral";
                if (isSuccess) badgeClass = "badge-success";
                else if (isScanStarted) badgeClass = "badge-info";
                else if (isFailed) badgeClass = "badge-danger";
                else if (isConfig) badgeClass = "badge-config";

                return (
                  <li key={event.id || `${event.created_at}-${event.action}`} className="discovery-log-item">
                    <div className="discovery-log-item-header">
                      <div className="discovery-log-action-group">
                        <span className={`discovery-log-badge ${badgeClass}`}>
                          {actionText}
                        </span>
                        {event.company_name && (
                          <span className="discovery-log-company">
                            {" "}· {event.company_name}
                          </span>
                        )}
                      </div>
                      <time className="discovery-log-time" dateTime={event.created_at}>
                        {formatTime(event.created_at)}
                      </time>
                    </div>
                    {event.detail && (
                      <p className="discovery-log-detail">{event.detail}</p>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="discovery-logs-empty">
              <p className="muted">
                {query || filter !== "all"
                  ? "No discovery logs match your current filter."
                  : "No discovery activity yet. Scan results and review decisions will appear here."}
              </p>
            </div>
          )}
        </div>

        <footer className="discovery-logs-modal-footer">
          <small className="muted">
            Showing {filteredLogs.length} of {activity?.length || 0} logged events · Live updates
          </small>
          <button
            type="button"
            className="discovery-btn discovery-logs-close-btn"
            onClick={onClose}
          >
            Close
          </button>
        </footer>
      </section>
    </div>,
    document.body
  );
}
