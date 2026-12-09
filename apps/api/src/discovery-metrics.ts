import type { Database } from "./db.js";
import { jobHasContactSQL } from "./job-match-scorecard.js";
import type { Input } from "./sources.js";

// Count outbound source requests only. No URLs, query strings or credentials are stored.
export async function recordSourceRequest(db: Database, provider: Input["provider"]) {
  const day = new Date().toISOString().slice(0, 10);
  await db.query(
    "INSERT INTO source_request_metrics(request_day,provider,request_count) VALUES($1::date,$2,1) ON CONFLICT(request_day,provider) DO UPDATE SET request_count=source_request_metrics.request_count+1",
    [day, provider],
  );
}

export async function discoveryMetrics(db: Database, now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const start = new Date(end.getTime() - 14 * 86400000);
  // The chart and stage cards use the same current, deduplicated job inventory.
  const inventory = `WITH inventory AS (
    SELECT r.id, COALESCE(p.retrieved_at,r.created_at) AS found_at,
      COALESCE(NULLIF(r.data->>'source',''),NULLIF(s.provider_config->>'source',''),'Unspecified') AS source,
      CASE WHEN ${jobHasContactSQL} THEN 'confirmed'
           WHEN r.data->>'workflowStage'='verification' THEN 'pending' ELSE 'discovered' END AS stage
    FROM records r LEFT JOIN discovery_proposals p ON p.id=r.data->>'discoveryProposalId'
    LEFT JOIN discovery_sources s ON s.id=p.source_id
    WHERE r.kind='job'
      AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true'
      AND COALESCE(r.data->>'removedByRecruiter','false')<>'true'
    UNION ALL
    SELECT p.id,p.retrieved_at,COALESCE(NULLIF(p.data->>'source',''),NULLIF(s.provider_config->>'source',''),'Unspecified'),'discovered' FROM discovery_proposals p
    JOIN discovery_sources s ON s.id=p.source_id
    WHERE s.provider IN ('mindcase','greenhouse','lever','ashby') AND p.status='pending'
      AND NOT EXISTS(SELECT 1 FROM records r WHERE r.kind='job'
        AND (r.id=p.record_id OR r.fingerprint=p.fingerprint OR r.data->>'discoveryProposalId'=p.id))
  )`;
  const [jobs, requests, tracking, totals, sources] = await Promise.all([
    db.query(inventory + " SELECT to_char(found_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,count(*)::int AS count FROM inventory WHERE found_at >= $1 AND found_at < $2 GROUP BY 1", [start.toISOString(), end.toISOString()]),
    db.query("SELECT to_char(request_day,'YYYY-MM-DD') AS day,sum(request_count)::int AS count FROM source_request_metrics WHERE provider='mindcase' AND request_day >= $1::date AND request_day < $2::date GROUP BY 1", [start.toISOString().slice(0,10), end.toISOString().slice(0,10)]),
    db.query("SELECT started_at FROM source_request_tracking WHERE id=1"),
    db.query(inventory + " SELECT count(*) FILTER(WHERE stage='discovered')::int AS discovered,count(*) FILTER(WHERE stage='pending')::int AS pending,count(*) FILTER(WHERE stage='confirmed')::int AS confirmed FROM inventory"),
    db.query(inventory + " SELECT source,count(*)::int AS count FROM inventory GROUP BY source ORDER BY count DESC,source"),
  ]);
  const trackingSince = tracking.rows[0]?.started_at
    ? new Date(tracking.rows[0].started_at).toISOString()
    : now.toISOString();
  const startedDay = trackingSince.slice(0,10);
  const jobCounts = new Map(jobs.rows.map(row => [row.day, Number(row.count)]));
  const requestCounts = new Map(requests.rows.map(row => [row.day, Number(row.count)]));
  const days = Array.from({length:14}, (_, i) => {
    const day = new Date(start.getTime() + i * 86400000).toISOString().slice(0,10);
    return { day, jobs: jobCounts.get(day) ?? 0, requests: day < startedDay ? null : requestCounts.get(day) ?? 0 };
  });
  const totalsRow = totals.rows[0];
  const counts = {discovered: Number(totalsRow.discovered), pending: Number(totalsRow.pending), confirmed: Number(totalsRow.confirmed)};
  return {days, trackingSince, timezone:"UTC", counts, sources: sources.rows};
}
