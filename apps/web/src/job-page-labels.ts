const jobPageLabels: Partial<Record<string, string>> = {
  "Job Discovery": "Discover",
  "Discovered jobs": "Results",
  "In verification": "Review",
  "Confirmed jobs": "Confirmed",
};

export function pageLabel(name: string) {
  if (import.meta.env.DEV && name === "Suggested matches") return "Manual Match";
  return jobPageLabels[name] ?? name;
}
