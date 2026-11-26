import {
  MagnifyingGlass,
  FileText,
  EnvelopeSimple,
  Phone,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { api, apiUrl } from "./api";
type Row = Record<string, any>;
const PAGE_SIZE = 25;

function useLibraryPage<T>(
  enabled: boolean,
  endpoint: "files" | "candidates",
  search: string,
  start: number,
  savedCount: number,
  shownCount: number,
) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    items: T[];
    total: number;
    error?: string;
  }>();
  const params = new URLSearchParams({
    q: search,
    offset: String(Math.max(0, start - savedCount)),
    limit: String(PAGE_SIZE - shownCount || 1),
  });
  const key = params.toString();

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let timer: number;
    function load() {
      api(`/resume-index/${endpoint}?${key}`).then(
        (data) => {
          if (!current) return;
          setResult({ key, items: data.items, total: data.total });
          if (endpoint === "candidates" && start === 0)
            timer = window.setTimeout(load, 15000);
        },
        (error: Error) => {
          if (!current) return;
          if (endpoint === "candidates" && error.message.startsWith("The resume index is starting")) {
            timer = window.setTimeout(load, 4000);
            return;
          }
          setResult({ key, items: [], total: 0, error: error.message });
        },
      );
    }
    timer = window.setTimeout(load, 150);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [enabled, endpoint, key, retry, start]);

  return {
    result: enabled && result?.key === key ? result : undefined,
    retry: () => {
      setResult(undefined);
      setRetry((value) => value + 1);
    },
  };
}

type IndexedCandidate = {
  id: string;
  name: string | null;
  filename: string;
  phone: string;
  email: string | null;
};

function ContactActions({ phone, email }: { phone: unknown; email: unknown }) {
  const number =
    typeof phone === "string" ? phone.trim().replace(/[\s().-]/g, "") : "";
  const address = typeof email === "string" ? email.trim() : "";
  const actions = [
    {
      label: "Call",
      Icon: Phone,
      href: /^\+?\d{7,15}$/.test(number) ? `tel:${number}` : "",
    },
    {
      label: "Email",
      Icon: EnvelopeSimple,
      href: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
        ? `mailto:${encodeURIComponent(address).replace("%40", "@")}`
        : "",
    },
  ];
  return (
    <div className="candidate-contact">
      {actions.map(({ label, Icon, href }) =>
        href ? (
          <a
            key={label}
            className="candidate-contact-action"
            href={href}
            aria-label={label}
            title={label}
          >
            <Icon size={18} aria-hidden="true" />
          </a>
        ) : (
          <button
            key={label}
            type="button"
            className="candidate-contact-action"
            disabled
            aria-label={`${label} unavailable`}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        ),
      )}
    </div>
  );
}

function CandidateList({
  records,
  library,
  indexStatus,
}: {
  records: Row[];
  library: boolean;
  indexStatus?: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const search = query.trim();
  const saved = useMemo(() => {
    const resumes = records.filter((record) => record.kind === "resume");
    const byId = new Map(resumes.map((record) => [record.id, record]));
    const byCandidate = new Map(
      resumes
        .filter((record) => record.data.candidateId)
        .map((record) => [record.data.candidateId, record]),
    );
    const phrase = search.toLowerCase();
    return records
      .filter((record) => record.kind === "candidate")
      .map((record) => {
        const resume =
          byId.get(record.data.resumeId) ?? byCandidate.get(record.id);
        const rawName = typeof record.data.name === "string" ? record.data.name.trim() : "";
        const fromDrive = record.data.source === "private_drive";
        const driveRoleHeading = fromDrive &&
          /^(?:(?:ASSISTANT|ART|SENIOR|JUNIOR|LEAD|PRIMARY|SECONDARY|SOFTWARE|DATA|PROJECT|PRODUCT|SALES|FINANCE|MARKETING|HR|CUSTOMER|SERVICE|SUPPORT|OPERATIONS|GENERAL|ADMINISTRATIVE) )*(?:TEACHER|ASSISTANT|MANAGER|ENGINEER|ANALYST|NURSE|ACCOUNTANT|DEVELOPER|DIRECTOR|SPECIALIST|CONSULTANT|COORDINATOR|REPRESENTATIVE|SUPERVISOR|TECHNICIAN|OFFICER|INTERN|ADMINISTRATOR|ASSOCIATE|RECRUITER|CHEF|DRIVER|CLERK|DESIGNER|SCIENTIST)$/.test(rawName);
        const role = driveRoleHeading ? rawName : "";
        const name = driveRoleHeading || !rawName || (fromDrive && /^\d+$/.test(rawName)) ? "Name unavailable" : rawName;
        const filename =
          resume?.data.filename ||
          resume?.data.name ||
          (resume
            ? `resume.${resume.data.type === "pdf" ? "pdf" : "txt"}`
            : "");
        const phone =
          record.data.phone || record.data.mobile || record.data.mobileNumber;
        return {
          record,
          resume,
          name,
          role,
          filename,
          phone,
          email: record.data.email,
        };
      })
      .filter(({ name, role, filename, email }) =>
        [name, role, filename, email].join(" ").toLowerCase().includes(phrase),
      )
      .sort((a, b) => Number(Boolean(a.role)) - Number(Boolean(b.role)) || a.name.localeCompare(b.name) || a.filename.localeCompare(b.filename));
  }, [records, search]);
  const start = (page - 1) * PAGE_SIZE;
  const shown = saved.slice(start, start + PAGE_SIZE);
  const { result: indexed, retry } = useLibraryPage<IndexedCandidate>(
    library,
    "candidates",
    search,
    start,
    saved.length,
    shown.length,
  );

  const localRows = shown.length < PAGE_SIZE ? (indexed?.items ?? []) : [];
  const total = saved.length + (indexed?.total ?? 0);
  return (
    <section className="panel candidate-records">
      {indexStatus}
      <div className="toolbar">
        <div className="search">
          <MagnifyingGlass size={18} aria-hidden="true" />
          <input
            aria-label="Search candidates"
            placeholder="Search candidates…"
            maxLength={200}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      {(shown.length > 0 || localRows.length > 0) && (
        <ul className="workspace-record-list" aria-label="Candidates">
          {shown.map(({ record, resume, name, role, filename, phone, email }) => (
            <li key={record.id} className="workspace-record-row candidate-record-row">
              <div className="workspace-record-copy">
                <strong>{name}</strong>
                {role && <small>{role}</small>}
              </div>
              {resume ? (
                <a className="candidate-resume-link"
                  href={apiUrl(`/resumes/${encodeURIComponent(resume.id)}?view=inline`)}
                  target="_blank" rel="noreferrer">
                  <FileText size={18} aria-hidden="true" /> {filename}
                </a>
              ) : <span className="muted">No résumé</span>}
              <ContactActions phone={phone} email={email} />
            </li>
          ))}
          {localRows.map((candidate) => (
            <li key={candidate.id} className="workspace-record-row candidate-record-row">
              <div className="workspace-record-copy"><strong>{candidate.name || "Name unavailable"}</strong></div>
              <a className="candidate-resume-link" href={apiUrl(`/resume-index/resumes/${candidate.id}`)}
                target="_blank" rel="noreferrer">
                <FileText size={18} aria-hidden="true" /> {candidate.filename}
              </a>
              <ContactActions phone={candidate.phone} email={candidate.email} />
            </li>
          ))}
        </ul>
      )}
      {library && !indexed && (
        <p className="muted" role="status">
          Loading candidates…
        </p>
      )}
      {indexed?.error && (
        <p role="status">
          {indexed.error}{" "}
          <button type="button" className="secondary" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {total === 0 && (!library || (indexed && !indexed.error)) && (
        <p className="muted" role="status">
          {search ? "No matching candidates" : "Candidates appear here after they submit a job application."}
        </p>
      )}
      {(total > PAGE_SIZE || page > 1) && (
        <nav className="job-list-pagination" aria-label="Candidate pages">
          <button
            className="secondary"
            type="button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span aria-live="polite">
            Page {page}
          </span>
          <button
            className="secondary"
            type="button"
            disabled={start + PAGE_SIZE >= total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}

export function CandidateRecords({
  view,
  records,
  onOpen,
  library = false,
  indexStatus,
}: {
  view: "Candidates" | "Resumes";
  records: Row[];
  onOpen: (row: Row) => void;
  library?: boolean;
  indexStatus?: React.ReactNode;
}) {
  if (view === "Resumes") {
    return (
      <ResumeRecords
        records={records}
        onOpen={onOpen}
        library={library}
        indexStatus={indexStatus}
      />
    );
  }
  return <CandidateList records={records} library={library} indexStatus={indexStatus} />;
}

function ResumeRecords({
  records,
  onOpen,
  library,
  indexStatus,
}: {
  records: Row[];
  onOpen: (row: Row) => void;
  library: boolean;
  indexStatus?: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const search = query.trim();
  const saved = records.filter(
    (record) =>
      record.kind === "resume" &&
      JSON.stringify(record.data).toLowerCase().includes(search.toLowerCase()),
  );
  const start = (page - 1) * PAGE_SIZE;
  const items = saved.slice(start, start + PAGE_SIZE);
  const { result, retry } = useLibraryPage<{
    id: string;
    filename: string;
    type: string;
  }>(library, "files", search, start, saved.length, items.length);
  const localFiles = items.length < PAGE_SIZE ? (result?.items ?? []) : [];
  const total = saved.length + (result?.total ?? 0);
  return (
    <section className="panel candidate-records">
      <div className="section-heading">
        <div>
          <h2>Resumes</h2>
          <p className="muted">
            {library
              ? "Candidate uploads and files in the local resume library."
              : "Resumes received through candidate applications."}
          </p>
          {indexStatus}
        </div>
      </div>
      <div className="toolbar">
        <div className="search">
          <MagnifyingGlass size={18} aria-hidden="true" />
          <input
            aria-label="Search resumes"
            placeholder="Search resumes…"
            maxLength={200}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      {(items.length > 0 || localFiles.length > 0) && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Resume</th>
                <th>Candidate</th>
                <th>Received</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((record) => {
                const candidate = records.find(
                  (item) =>
                    item.kind === "candidate" &&
                    (item.data.resumeId === record.id ||
                      item.id === record.data.candidateId),
                );
                return (
                  <tr key={record.id}>
                    <td>
                      <button
                        className="text-button"
                        onClick={() => onOpen(record)}
                      >
                        {record.data.filename || record.data.name || "Resume"}
                      </button>
                      <small>{record.data.type || "File"}</small>
                    </td>
                    <td>{candidate?.data.name || "Not linked"}</td>
                    <td>
                      {record.created_at
                        ? new Date(record.created_at).toLocaleDateString()
                        : "Not recorded"}
                    </td>
                    <td>
                      <a href={apiUrl("/resumes/" + record.id)}>Download</a>
                    </td>
                  </tr>
                );
              })}
              {localFiles.map((file) => (
                <tr key={file.id}>
                  <td>
                    {file.filename}
                    <small>{file.type} · Dev library</small>
                  </td>
                  <td>—</td>
                  <td>—</td>
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {library && !result && (
        <p className="muted" role="status">
          Loading resume files…
        </p>
      )}
      {result?.error && (
        <p role="status">
          {result.error}{" "}
          <button type="button" className="secondary" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {total === 0 && (!library || (result && !result.error)) && (
        <div className="empty">
          <FileText size={30} aria-hidden="true" />
          <h3>{search ? "No matching resumes" : "No resumes yet"}</h3>
        </div>
      )}
      {(total > PAGE_SIZE || page > 1) && (
        <nav
          className="job-list-pagination"
          aria-label="Resume list pagination"
        >
          <button
            className="secondary"
            type="button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span aria-live="polite">
            Page {page}
            {(!library || result) && ` · ${total} resumes`}
          </span>
          <button
            className="secondary"
            type="button"
            disabled={start + PAGE_SIZE >= total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}
