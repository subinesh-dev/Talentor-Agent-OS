import { devFeatures } from "./dev-features";
const jobPageLabels: Partial<Record<string, string>> = {
  "Job Discovery": "Fetch",
  "Discovered jobs": "Leads",
  "In verification": "Pitch",
  "Confirmed jobs": "Jobs",
  Candidates: "Talent",
  "Job posts": "Posts",
  "Agent’s Match": "Match",
  "Agent's Match": "Match",
};

export function pageLabel(name: string) {
  if (devFeatures && name === "Suggested matches") return "Manual Match";
  return jobPageLabels[name] ?? name;
}
