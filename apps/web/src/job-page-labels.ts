const jobPageLabels: Partial<Record<string, string>> = {
  "Job Discovery": "Fetch",
  "Suggested matches": "Manual Match",
  "Discovered jobs": "Leads",
  "In verification": "Pitch",
  "Confirmed jobs": "Vacancies",
  Candidates: "Candidate",
  "Job posts": "Posts",
  "Agent’s Match": "Rank",
  "Agent's Match": "Rank",
};

export function pageLabel(name: string) {
  return jobPageLabels[name] ?? name;
}
