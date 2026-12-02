export type Workflow = "jobs" | "match" | "candidates";
export type SearchMode = "auto" | "chat" | "preloaded";
export type TalentStage = "leads" | "pitch" | "talent";

const workflowPaths: Record<Workflow, string> = {
  jobs: "/vacancies", match: "/rank", candidates: "/candidate",
};

const pages: Record<Workflow, Record<string, string>> = {
  jobs: {
    "Job Discovery": "/vacancies/fetch",
    "Discovered jobs": "/vacancies/jobs/leads",
    "In verification": "/vacancies/jobs/pitch",
    "Confirmed jobs": "/vacancies/jobs",
    Clients: "/vacancies/clients",
  },
  match: {
    "Agent’s Match": "/rank",
    "Confirmed jobs": "/rank/data/vacancies",
    Candidates: "/rank/data/candidate",
    Resumes: "/rank/data/resumes",
    Placements: "/rank/placements",
    "Suggested matches": "/rank/suggestions",
  },
  candidates: {
    "Talent Intake": "/candidate/intake",
    Candidates: "/candidate/profiles",
    Resumes: "/candidate/resumes",
    "Job posts": "/candidate/posts",
  },
};

const legacyPages: Record<Workflow, Record<string, string>> = {
  jobs: {
    "Job Discovery": "/jobs/fetch",
    "Discovered jobs": "/jobs/jobs/leads",
    "In verification": "/jobs/jobs/pitch",
    "Confirmed jobs": "/jobs/jobs",
    Clients: "/jobs/clients",
  },
  match: {
    "Agent’s Match": "/match",
    "Confirmed jobs": "/match/data/jobs",
    Candidates: "/match/data/talent",
    Resumes: "/match/data/resumes",
    Placements: "/match/placements",
    "Suggested matches": "/match/suggestions",
  },
  candidates: {
    "Talent Intake": "/talent/intake",
    Candidates: "/talent/talent",
    Resumes: "/talent/resumes",
    "Job posts": "/talent/posts",
  },
};

const sharedPages: Record<string, string> = {
  Dashboard: "/dashboard",
  "Search Mandate": "/search-mandate",
  "Agent Team": "/agent-team",
  Recruitment: "/recruitment",
  Tasks: "/recruitment/tasks",
  Approvals: "/recruitment/reviews",
};
const workRecords = new Set([
  "Discovered jobs", "In verification", "Pending jobs", "Confirmed jobs",
  "Clients", "Candidates", "Resumes", "Placements", "Suggested matches", "Agent’s Match",
]);

export function workspacePath(workflow: Workflow, page: string) {
  const name = page === "Pending jobs" ? "In verification" : page === "Work Queue" ? "Tasks" : page;
  return pages[workflow][name] ?? (workflowPaths[workflow] + (sharedPages[name] ?? sharedPages.Dashboard));
}

export function matchJobPath(id: string, title?: string) {
  const slug = (title ?? "").toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "").slice(0, 70).replace(/-$/, "");
  return "/rank/" + (slug || "job") + "--" + encodeURIComponent(id);
}

export function searchPath(page: "/vacancies/fetch" | "/candidate/intake", mode: SearchMode | null) {
  return mode ? page + "/" + mode : page;
}

export function talentStagePath(stage: TalentStage) {
  return stage === "talent" ? "/candidate/profiles" : "/candidate/profiles/" + stage;
}

export function readWorkspaceRoute(pathname: string) {
  const path = pathname.replace(/\/+$/, "") || "/";
  const prefix = path.split("/")[1];
  const workflow: Workflow =
    prefix === "rank" || prefix === "match"
      ? "match"
      : prefix === "candidate" || prefix === "talent"
        ? "candidates"
        : "jobs";
  let name = "Dashboard";
  let mode: SearchMode | null = null;
  let talentStage: TalentStage = "talent";
  let matchJobId: string | undefined;
  let office = false;

  const matched = /^\/(?:rank|match)\/[^/]+?--([^/]+)$/.exec(path);
  const search = /^(\/vacancies\/fetch|\/jobs\/fetch|\/candidate\/intake|\/talent\/intake)\/(auto|chat|preloaded)$/.exec(path);
  const talent = /^\/(?:candidate\/profiles|candidate\/candidate|talent\/talent)\/(leads|pitch|talent)$/.exec(path);
  const matchSuggestion = /^\/(?:rank|match)\/suggestions\/([^/]+)$/.exec(path);
  if (path === "/agents-office") {
    office = true;
  } else if (matched || matchSuggestion) {
    name = matched ? "Agent’s Match" : "Suggested matches";
    try { matchJobId = decodeURIComponent((matched ?? matchSuggestion)![1]) || undefined; }
    catch { /* A malformed link opens the list. */ }
  } else if (search) {
    name = search[1] === "/vacancies/fetch" || search[1] === "/jobs/fetch" ? "Job Discovery" : "Talent Intake";
    mode = search[2] as SearchMode;
  } else if (talent) {
    name = "Candidates";
    talentStage = talent[1] as TalentStage;
  } else {
    const legacyPrefix = workflow === "jobs" ? "/jobs" : workflow === "match" ? "/match" : "/talent";
    name = Object.keys(pages[workflow]).find(page => workspacePath(workflow, page) === path)
      ?? Object.keys(legacyPages[workflow]).find(page => legacyPages[workflow][page] === path)
      ?? Object.keys(sharedPages).find(page => workspacePath(workflow, page) === path || (legacyPrefix + sharedPages[page]) === path)
      ?? "Dashboard";
  }
  const queueView = name === "Tasks" ? "tasks" : name === "Approvals" ? "reviews" : "records";
  return {
    workflow, mode, talentStage, matchJobId, office, queueView,
    page: workRecords.has(name) || queueView !== "records" ? "Recruitment" : name,
    tab: workRecords.has(name) ? name : "Discovered jobs",
  };
}
