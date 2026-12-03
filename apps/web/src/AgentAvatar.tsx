
import candidateSheet from "./assets/avatars/sample-candidates.png";
import companySheet from "./assets/avatars/sample-companies.png";
import { useState } from "react";
import { User } from "@phosphor-icons/react";
import agentWorkerImg from "./assets/avatars/agent-worker.png";
import candidateIntakeImg from "./assets/avatars/candidate-intake.png";

export type AgentRole =
  | "discovery"
  | "match"
  | "intake"
  | "drafting"
  | "coordinator";

const AGENT_META: Record<
  AgentRole,
  { label: string; src: string; accent: string }
> = {
  discovery: {
    label: "Job Discovery",
    src: agentWorkerImg,
    accent: "#9294bd",
  },
  match: {
    label: "Match Evidence",
    src: agentWorkerImg,
    accent: "#a2809e",
  },
  drafting: {
    label: "Job Post Drafting",
    src: agentWorkerImg,
    accent: "#709db4",
  },
  intake: {
    label: "Candidate Intake",
    src: candidateIntakeImg,
    accent: "#72a996",
  },
  coordinator: {
    label: "Talentor Coordinator",
    src: agentWorkerImg,
    accent: "#b0a16f",
  },
};

export function AgentAvatar({
  agent,
  size = 28,
  decorative = true,
  className = "",
}: {
  agent: AgentRole;
  size?: number;
  decorative?: boolean;
  className?: string;
}) {
  const meta = AGENT_META[agent];
  return (
    <span
      className={`talentor-agent-avatar${className ? ` ${className}` : ""}`}
      data-agent={agent}
      style={{
        width: size,
        height: size,
        borderColor: meta.accent,
      }}
      aria-hidden={decorative ? "true" : undefined}
    >
      <img
        src={meta.src}
        alt={decorative ? "" : `${meta.label} avatar`}
        width={size}
        height={size}
        loading="lazy"
      />
    </span>
  );
}

export function deriveInitials(name?: string | null): string {
  const cleaned = (name ?? "").trim();
  if (!cleaned || /^name unavailable$/i.test(cleaned)) return "";
  const parts = cleaned
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const TONE_PALETTE = [
  "is-tone-teal",
  "is-tone-sky",
  "is-tone-indigo",
  "is-tone-emerald",
  "is-tone-slate",
] as const;

function toneForName(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return TONE_PALETTE[Math.abs(hash) % TONE_PALETTE.length];
}

function safeImageUrl(url?: string | null): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? parsed.href
      : "";
  } catch {
    return "";
  }
}

export function EmployerAvatar({
  company,
  logoUrl,
  size = 34,
  className = "",
}: {
  company?: string | null;
  logoUrl?: string | null;
  size?: number;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const safeLogo = safeImageUrl(logoUrl);
  const initials = deriveInitials(company) || "JB";
  const tone = toneForName(company || initials);

  if (safeLogo && !imgFailed) {
    return (
      <span
        className={`employer-avatar has-logo${className ? ` ${className}` : ""}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img
          src={safeLogo}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      className={`employer-avatar ${tone}${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export function PersonInitialsAvatar({
  name,
  className = "",
  sampleFile,
  photoUrl,
  openToWork,
}: {
  sampleFile?: string;
  name?: string | null;
  className?: string;
  photoUrl?: string | null;
  openToWork?: boolean | null;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const safePhoto = safeImageUrl(photoUrl);
  const dot = openToWork === true ? (
    <span className="open-to-work-dot" title="Open to work" aria-label="Open to work" />
  ) : null;
  if (safePhoto && !imgFailed) {
    return (
      <span className="person-avatar-wrap">
        <span
          className={`list-card-avatar is-person has-photo${className ? ` ${className}` : ""}`}
          aria-hidden="true"
        >
          <img
            src={safePhoto}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
          />
        </span>
        {dot}
      </span>
    );
  }
  const initials = deriveInitials(name);
  const samples = ["maya tan","daniel lim","priya mehta","jonah koh","nisha rao","adrian wong","elena cruz","raymond yeo","amira rahman","luca reyes","sofia ong","benjamin teo","rachel goh","marcus lee","phoebe lau","idris malik","leah ng","vincent chua","mei chen","tariq hassan"];
  const tiles = [3,0,5,6,16,4,7,12,1,8,9,14,11,18,15,10,19,17,13,2];
  const sampleIndex = samples.indexOf((name ?? "").trim().toLowerCase());
  const expectedFile = sampleIndex >= 0 ? String(sampleIndex + 1).padStart(2, "0") + "-" + samples[sampleIndex].replace(/ /g, "-") + "-resume.pdf" : "";
  const tile = sampleFile?.toLowerCase() === expectedFile ? tiles[sampleIndex] : undefined;
  if (tile !== undefined) {
    return (
      <span className="person-avatar-wrap">
        <span className="list-card-avatar is-person" title="Fictional sample portrait" aria-hidden="true" style={{ backgroundImage: `url(${candidateSheet})`, backgroundSize: "500% 400%", backgroundPosition: `${tile % 5 * 25}% ${Math.floor(tile / 5) * 100 / 3}%` }} />
        {dot}
      </span>
    );
  }
  return (
    <span className="person-avatar-wrap">
      <span
        className={`list-card-avatar is-person${initials ? " has-initials" : ""}${className ? ` ${className}` : ""}`}
        aria-hidden="true"
      >
        {initials || <User size={18} />}
      </span>
      {dot}
    </span>
  );
}

export function LinkedInIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className="source-brand-icon is-linkedin"
    >
      <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
    </svg>
  );
}

export function MyCareersFutureIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="source-brand-icon is-mcf"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M7 15V9l2.5 3.5L12 9v6" />
      <path d="M15.5 15V9h2.5" />
      <path d="M15.5 12H17.5" />
    </svg>
  );
}

const SOURCE_LABELS: Record<string, string> = {
  linkedin: "LinkedIn",
  indeed: "Indeed",
  glassdoor: "Glassdoor",
  naukri: "Naukri",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  wellfound: "Wellfound",
  internshala: "Internshala",
  upwork: "Upwork",
  mindcase: "Mindcase",
};

export function formatSourceLabel(source?: string | null, provider?: string | null) {
  const s = (source ?? "").trim().toLowerCase();
  const p = (provider ?? "").trim().toLowerCase();
  if (s && SOURCE_LABELS[s]) return SOURCE_LABELS[s];
  if (p && SOURCE_LABELS[p]) return SOURCE_LABELS[p];
  if (s) return s.charAt(0).toUpperCase() + s.slice(1);
  if (p) return p.charAt(0).toUpperCase() + p.slice(1);
  return "Source";
}

export function SampleCompanyAvatar({ company, logoUrl, size }: { company?: string; logoUrl?: string | null; size?: number }) {
  if (safeImageUrl(logoUrl)) return <EmployerAvatar company={company} logoUrl={logoUrl} size={size} />;
  const companies = ["nexadept", "augmentus robotics", "the lego group", "netflix", "red hat", "singapore airlines"];
  const index = companies.indexOf((company ?? "").trim().toLowerCase());
  if (index < 0) return <EmployerAvatar company={company} logoUrl={logoUrl} size={size} />;
  return <span className="list-card-avatar" title="Illustrative company icon" aria-hidden="true" style={{ ...(size ? { width: size, height: size } : {}), backgroundImage: `url(${companySheet})`, backgroundSize: "300% 200%", backgroundPosition: `${index % 3 * 50}% ${Math.floor(index / 3) * 100}%` }} />;
}
