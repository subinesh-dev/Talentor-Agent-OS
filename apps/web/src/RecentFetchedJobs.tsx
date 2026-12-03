import { useEffect, useState } from "react";
import { CircleNotch } from "@phosphor-icons/react";
import {
  EmployerAvatar,
} from "./AgentAvatar";

export type JobHistoryRecord = {
  id?: string;
  kind?: string;
  provider?: string;
  source?: string;
  retrieved_at?: string;
  data?: {
    title?: string;
    company?: string;
    companyLogoUrl?: string;
    logoUrl?: string;
    companyLogo?: string;
    location?: string;
    retrievedAt?: string;
    provider?: string;
    source?: string;
    discoveryProposalId?: string;
    vacancyConfirmed?: boolean;
    removedByRecruiter?: boolean;
    retiredDiscoveryProvider?: boolean;
  };
};

const sources: Record<string, string> = {
  drive: "Google Drive",
  mindcase: "Mindcase",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
};
const dateFormat = new Intl.DateTimeFormat("en-SG", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function RecentFetchedJobs({ api, records, onResults }: {
  api: (path: string) => Promise<{ jobs?: JobHistoryRecord[] }>;
  records: JobHistoryRecord[];
  onResults: () => void;
}) {
  const [history, setHistory] = useState<JobHistoryRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const [results, review] = await Promise.all([
          api("/discovery/jobs?stage=discovered"),
          api("/discovery/jobs?stage=verification"),
        ]);
        if (active) {
          setHistory([...(results.jobs ?? []), ...(review.jobs ?? [])]);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [api, retry]);

  const jobs = [...(history ?? []), ...records.filter(({ kind, data }) =>
    kind === "job" && data?.vacancyConfirmed === true &&
    !data.removedByRecruiter && !data.retiredDiscoveryProvider &&
    Boolean(data.discoveryProposalId || sources[data.provider ?? ""]),
  )].flatMap(({ id, data, retrieved_at }) => {
    const retrievedAt = retrieved_at ?? data?.retrievedAt ?? "";
    const timestamp = Date.parse(retrievedAt);
    if (!id || !data?.title || !Number.isFinite(timestamp)) return [];
    return [{
      id,
      title: data.title,
      company: data.company ?? "",
      logoUrl: data.logoUrl ?? data.companyLogo ?? data.companyLogoUrl,
      details: [data.company, data.location].filter(Boolean).join(" · "),
      retrievedAt,
      timestamp,
    }];
  }).sort((a, b) => b.timestamp - a.timestamp);
  const seen = new Set<string>();
  const latest = jobs.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).slice(0, 5);

  return (
    <section className="panel discovery-recent-jobs" aria-labelledby="discovery-recent-jobs-title">
      <div className="section-heading">
        <div className="discovery-recent-heading-title">
          <h2 id="discovery-recent-jobs-title">Recently fetched jobs</h2>
          {!history && !failed && (
            <span className="discovery-recent-inline-loading muted" role="status">
              <span aria-hidden="true">·</span>
              <CircleNotch size={15} className="chat-spinner" aria-hidden="true" />
              <span>Loading</span>
            </span>
          )}
        </div>
        <button type="button" className="secondary" onClick={onResults}>View Results</button>
      </div>
      {failed && (
        <div className="discovery-recent-status" role="status">
          <span>Couldn’t load the latest jobs.</span>
          <button type="button" className="text-button" onClick={() => { setFailed(false); setRetry((value) => value + 1); }}>Retry</button>
        </div>
      )}
      {history && latest.length === 0 && !failed && <p className="muted">Fetched jobs will appear here after a search.</p>}
      {latest.length > 0 && (
        <ul className="discovery-recent-list">
          {latest.map(({ id, title, company, logoUrl, details, retrievedAt, timestamp }) => (
            <li key={id}>
              <div className="discovery-recent-lead">
                <EmployerAvatar company={company} logoUrl={logoUrl} size={38} />
                <div>
                  <strong>{title}</strong>
                  {details && <p>{details}</p>}
                </div>
              </div>
              <div className="discovery-recent-meta">
                <time dateTime={retrievedAt}>{dateFormat.format(timestamp)}</time>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
