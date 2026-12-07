import { useEffect, useState } from "react";
import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { ThemeControl } from "./theme";
import { cleanHtmlText } from "./utils";
import { apiUrl } from "./api";
type Row = Record<string, any>;
type Api = (path: string, method?: string, body?: unknown) => Promise<any>;
const fields: Record<string, string[]> = {
  Clients: [
    "id",
    "name",
    "category",
    "companyWebsite",
    "companyType",
    "contactName",
    "contactRole",
    "contactEmail",
    "contactPhone",
    "contactProfileUrl",
    "contactEvidenceUrl",
    "contactVerification",
    "status",
    "notes",
  ],
  Jobs: [
    "id",
    "clientId",
    "title",
    "company",
    "category",
    "location",
    "description",
    "requirements",
    "salary",
    "employmentType",
    "sourceUrl",
    "sourceStatus",
    "companyWebsite",
    "companyType",
    "contactName",
    "contactRole",
    "contactEmail",
    "contactPhone",
    "contactProfileUrl",
    "contactEvidenceUrl",
    "retrievedAt",
    "contactVerification",
    "vacancyConfirmed",
    "serviceAgreed",
    "confirmationNotes",
  ],
  Candidates: [
    "id",
    "name",
    "email",
    "phone",
    "jobId",
    "status",
    "skills",
    "experience",
    "resumeId",
    "consent",
    "notes",
  ],
  Placements: [
    "id",
    "candidateId",
    "jobId",
    "clientId",
    "status",
    "startDate",
    "salary",
    "fee",
    "notes",
  ],
};
const kinds: Record<string, string> = {
  Clients: "client",
  Jobs: "job",
  Candidates: "candidate",
  Placements: "placement",
};
const nice = (s: string) =>
  s
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (v) => v.toUpperCase())
    .replace("Id", "ID")
    .replace("Url", "URL");
export function SetupGate({
  api,
  children,
}: {
  api: Api;
  children: React.ReactNode;
}) {
  const [required, setRequired] = useState<boolean | null>(null),
    [hosted, setHosted] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api("/setup")
      .then((r) => {
        setRequired(r.required);
        setHosted(r.tokenLocation === "backend_environment");
      })
      .catch((e) => setError(e.message));
  }, []);
  if (required === null)
    return (
      <div className="loading" role={error ? "alert" : "status"}>
        {error || "Opening workspace…"}
        {error && (
          <button className="secondary" onClick={() => location.reload()}>
            Retry connection
          </button>
        )}
      </div>
    );
  if (!required) return <>{children}</>;
  return (
    <div className="login">
      <section className="login-story">
        <a className="brand" href="/">
          <span className="brand-mark">T</span>
          <strong>Talentor</strong>
          <span className="brand-sub">AGENT OS</span>
        </a>
        <div>
          <div className="eyebrow">YOUR RECRUITMENT WORKSPACE</div>
          <h1>Make it yours.</h1>
          <p>
            Create your administrator account to begin. Your workspace starts
            with empty recruitment records and a configured agent team.
          </p>
        </div>
        <small>Singapore · All industries</small>
      </section>
      <section className="login-form">
        <ThemeControl />
        <h2>Set up Talentor</h2>
        <p className="muted">
          {hosted ? (
            <>
              Use the private SETUP_TOKEN configured in the backend environment.
              It cannot create another administrator after setup.
            </>
          ) : (
            <>
              Use the one-time token saved on this computer in{" "}
              <code>.data/setup-token.txt</code>. It is removed after setup.
            </>
          )}
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            const f = new FormData(e.currentTarget);
            try {
              await api("/setup", "POST", Object.fromEntries(f));
              setRequired(false);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Setup token
            <input name="token" type="password" required autoComplete="off" />
          </label>
          <label>
            Your name
            <input name="name" required minLength={2} autoComplete="name" />
          </label>
          <label>
            Work email
            <input name="email" type="email" required autoComplete="email" />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              minLength={14}
              required
              autoComplete="new-password"
            />
          </label>
          <small className="muted">
            Use at least 14 characters. No demo accounts are enabled.
          </small>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <button className="primary" disabled={busy}>
            Create administrator
          </button>
        </form>
      </section>
    </div>
  );
}
export function RecordEditor({
  api,
  record,
  close,
  saved,
  allowedTables,
  initialTable,
}: {
  api: Api;
  initialTable?: string;
  allowedTables?: string[];
  record?: Row | null;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const tab =
    Object.keys(kinds).find((t) => kinds[t] === record?.kind) || initialTable || "Clients";
  const [table, setTable] = useState(tab),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const f = new FormData(e.currentTarget);
        const data = Object.fromEntries(f);
        delete data.table;
        try {
          await api(
            record ? "/records/" + record.id : "/records",
            record ? "PATCH" : "POST",
            { kind: kinds[table], data, version: record?.version || 1 },
          );
          await saved();
          close();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {!record && (
        <label>
          Record type
          <select
            name="table"
            value={table}
            onChange={(e) => setTable(e.target.value)}
          >
            {Object.keys(fields).filter(t => !allowedTables || allowedTables.includes(t)).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      )}
      <p className="muted">
        {allowedTables ? "Leave unpublished contact fields blank." : "Stable IDs connect clients, jobs, candidates and placements. Leave unpublished contact fields blank. Candidate records require consent."}
      </p>
      <div className="record-form-grid" key={table}>
        {(record
          ? fields[table].filter((h) => ![
              "jobId", "status", "skills", "experience", "resumeId",
              "clientId", "description", "requirements", "sourceStatus",
              "companyType", "contactRole", "contactEvidenceUrl",
              "retrievedAt", "contactVerification",
            ].includes(h))
          : fields[table]
        ).map((h) => (
          <label key={h}>
            {nice(h)}
            {[
              "description",
              "requirements",
              "experience",
              "notes",
              "confirmationNotes",
            ].includes(h) ? (
              <textarea
                name={h}
                rows={3}
                maxLength={30000}
                defaultValue={
                  h === "description"
                    ? cleanHtmlText(record?.data[h] || "")
                    : Array.isArray(record?.data[h])
                      ? record?.data[h].join(" | ")
                      : record?.data[h] || ""
                }
                placeholder={
                  h === "experience"
                    ? "Optional job-related summary; private resume contents stay in storage"
                    : h === "requirements"
                      ? "Separate criteria with |"
                      : ""
                }
              />
            ) : ["vacancyConfirmed", "serviceAgreed", "consent"].includes(h) ? (
              <select
                name={h}
                defaultValue={record?.data[h] ? "TRUE" : "FALSE"}
              >
                <option value="FALSE">No</option>
                <option value="TRUE">Yes — evidence recorded</option>
              </select>
            ) : (
              <input
                name={h}
                defaultValue={
                  h === "id" ? record?.id || "" : record?.data[h] || ""
                }
                readOnly={!!record && h === "id"}
                required={
                  h === "id" ||
                  h === "name" ||
                  (table === "Jobs" &&
                    [
                      "title",
                      "company",
                      "category",
                      "location",
                      "sourceUrl",
                    ].includes(h)) ||
                  (table === "Candidates" && h === "email") ||
                  (table === "Placements" &&
                    ["candidateId", "jobId", "status"].includes(h))
                }
                type={
                  h.toLowerCase().includes("email")
                    ? "email"
                    : h === "startDate"
                      ? "date"
                      : "text"
                }
                maxLength={h === "id" ? 100 : 1000}
              />
            )}
          </label>
        ))}
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <button className="primary" disabled={busy}>
        Save {kinds[table]}
      </button>
    </form>
  );
}
export function SheetPanel({
  api,
  sheet,
  admin,
  saved,
}: {
  api: Api;
  sheet: Row;
  admin: boolean;
  saved: () => Promise<void>;
}) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [open, setOpen] = useState(false);

  return (
    <section className="panel sheet-panel">
      <div className="section-heading">
        <h2>Google Sheets</h2>
        <span className="badge">
          {sheet.configured ? "Credentials configured" : "Connection required"}
        </span>
      </div>
      <p>
        Import records or download CSV exports. Talentor is the source of truth for job stages.
      </p>
      <p className="muted">{
        sheet.jobMirror?.enabled
          ? "Job stage sync is enabled in dev."
          : "Job stage sync is off."
      } {sheet.jobMirror?.lastSyncedAt && (
        <>Last sync: {new Date(sheet.jobMirror.lastSyncedAt).toLocaleString()}.</>
      )}</p>
      {sheet.jobMirror?.error && <p className="muted" role="status">{sheet.jobMirror.error}</p>}
      <p className="muted">
        Results, Review and Confirmed are managed workbook tabs when sync is enabled.
      </p>
      <div style={{ marginBottom: "16px" }}>
        <a
          className="secondary"
          href={sheet.url}
          target="_blank"
          rel="noreferrer"
        >
          Open data–entry workbook ↗
        </a>
      </div>

      <div className="sheet-dropdown-container">
        <button
          type="button"
          className="sheet-dropdown-trigger"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          <span>Workbook Synchronization & Data Exports</span>
          {open ? <CaretUp size={16} /> : <CaretDown size={16} />}
        </button>

        {open && (
          <div className="sheet-dropdown-content">
            <p className="muted">
              The database remains the operational source of truth. Dashboard
              edits are protected from conflicting Sheet imports. Blank Sheet
              rows do not delete records.
            </p>
            {admin && (
              <div style={{ margin: "14px 0" }}>
                <button
                  className="primary"
                  disabled={busy || !sheet.configured}
                  onClick={async () => {
                    setBusy(true);
                    setMessage("");
                    try {
                      const r = await api("/sheets/import", "POST");
                      setMessage(
                        r.inserted +
                          " new, " +
                          r.updated +
                          " updated, " +
                          r.unchanged +
                          " unchanged records.",
                      );
                      await saved();
                    } catch (e) {
                      setMessage((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Import workbook
                </button>
              </div>
            )}
            {!sheet.configured && (
              <p
                className="muted"
                style={{ fontSize: "12px", marginTop: "8px" }}
              >
                Configure a private service-account file on the backend (set{" "}
                <code>GOOGLE_SERVICE_ACCOUNT_FILE</code> and{" "}
                <code>GOOGLE_SHEETS_ID</code> in <code>.env</code>) and share
                your workbook with that service account email.
              </p>
            )}
            {sheet.lastImport && (
              <p
                className="muted"
                style={{ fontSize: "12px", marginTop: "8px" }}
              >
                Last import:{" "}
                {new Date(sheet.lastImport.created_at).toLocaleString()}
              </p>
            )}
            <div
              style={{
                marginTop: "18px",
                paddingTop: "14px",
                borderTop: "1px solid var(--line)",
              }}
            >
              <h3 style={{ fontSize: "14px", marginBottom: "10px" }}>
                Export current records
              </h3>
              <div className="sheet-exports">
                {Object.keys(fields).map((t) => (
                  <a
                    key={t}
                    href={apiUrl("/records/export/" + t)}
                    className="secondary"
                  >
                    {t} CSV ↓
                  </a>
                ))}
              </div>
              <small
                style={{
                  display: "block",
                  marginTop: "8px",
                  color: "var(--muted)",
                }}
              >
                CSV export is a manual reporting option. Automatic write-back is
                not enabled.
              </small>
            </div>
            {message && (
              <div
                role="status"
                className="notice"
                style={{ marginTop: "14px" }}
              >
                {message}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
