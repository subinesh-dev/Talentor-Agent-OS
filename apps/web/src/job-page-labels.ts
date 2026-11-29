const jobPageLabels: Partial<Record<string, string>> = {
  "Job Discovery": "Fetch",
  "Suggested matches": "Manual Match",
  "Discovered jobs": "Leads",
  "In verification": "Pitch",
  "Confirmed jobs": "Jobs",
  Candidates: "Talent",
  "Job posts": "Posts",
  "Agent’s Match": "Match",
  "Agent's Match": "Match",
};

export function pageLabel(name: string) {
  return jobPageLabels[name] ?? name;
}
