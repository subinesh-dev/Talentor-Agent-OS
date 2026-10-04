import { DiscoveryMonitor } from "./DiscoveryMonitor";
import { useState } from "react";
import { Briefcase, CaretDown } from "@phosphor-icons/react";
const sources = {
  jsearch: {
    name: "Multi-Platform Aggregator (LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice)",
    docs: "https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch",
    example: "query tag e.g. software-engineer or employer name (uses JSEARCH_API_KEY)",
  },
  greenhouse: {
    name: "Greenhouse",
    docs: "https://developers.greenhouse.io/job-board.html",
    example: "job-boards.greenhouse.io/company → company",
  },
  lever: {
    name: "Lever",
    docs: "https://github.com/lever/postings-api",
    example: "jobs.lever.co/company → company (global boards)",
  },
  ashby: {
    name: "Ashby",
    docs: "https://developers.ashbyhq.com/docs/public-job-posting-api",
    example: "jobs.ashbyhq.com/company → company",
  },
};
export function PublicJobSources({
  api,
  saved,
}: {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
}) {
  const [provider, setProvider] = useState<keyof typeof sources>("jsearch");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  return (
    <>
      <DiscoveryMonitor api={api} saved={saved} />
      <section className="panel" style={{ marginBottom: 20 }}>
        <details className="public-sources">
          <summary
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
              cursor: "pointer",
              fontWeight: 600,
            }}
          >
            <Briefcase size={24} />
            Public & Multi-Platform Job Sources
            <small className="muted">LinkedIn · Indeed · Glassdoor · ZipRecruiter · Dice · ATS Boards</small>
            <CaretDown size={18} />
          </summary>
          <p>
            Import published Singapore vacancies from an employer’s public job
            board. These services host career pages; they are not necessarily
            recruitment agencies. Contacts and the hiring employer still need
            verification.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setMessage("");
              setError("");
              const f = new FormData(e.currentTarget);
              try {
                const r = await api("/sources/import", "POST", {
                  provider,
                  board: f.get("board"),
                  companyName: f.get("companyName"),
                });
                setMessage(
                  `${r.imported} imported · ${r.duplicates} duplicates · ${r.skipped} outside scope or unlisted · ${r.invalid} invalid. Examined ${r.examined} postings (maximum 5,000 checked; 500 Singapore results).`,
                );
                await saved();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="record-form-grid">
              <label>
                Job source
                <select
                  aria-label="Job source"
                  value={provider}
                  onChange={(e) =>
                    setProvider(e.target.value as keyof typeof sources)
                  }
                  disabled={busy}
                >
                  {Object.entries(sources).map(([id, s]) => (
                    <option key={id} value={id}>
                      {s.name} public job board
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Employer board identifier
                <input
                  name="board"
                  aria-label="Employer board identifier"
                  required
                  pattern="[a-zA-Z0-9_-]{1,80}"
                  maxLength={80}
                  disabled={busy}
                />
                <small className="muted">{sources[provider].example}</small>
              </label>
              <label>
                Posting company name
                <input
                  name="companyName"
                  aria-label="Posting company name"
                  required
                  minLength={2}
                  maxLength={200}
                  disabled={busy}
                />
                <small className="muted">
                  Use the name published on the board. The employer identity
                  remains unverified.
                </small>
              </label>
            </div>
            <button className="primary" disabled={busy}>
              {busy
                ? "Importing public vacancies…"
                : "Import Singapore vacancies"}
            </button>{" "}
            <a href={sources[provider].docs} target="_blank" rel="noreferrer">
              Source documentation ↗
            </a>
          </form>
          {message && (
            <p className="notice" role="status">
              {message}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <p className="muted">
            Manual imports · source links preserved · duplicates skipped · no
            model calls. This covers the selected board only. No login bypass or
            LinkedIn scraping.
          </p>
        </details>
      </section>
    </>
  );
}
