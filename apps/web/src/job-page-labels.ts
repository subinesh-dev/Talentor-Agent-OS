const jobPageLabels: Partial<Record<string, string>> = {
  "Job Discovery": "Discover",
  "Discovered jobs": "Results",
  "In verification": "Review",
  "Confirmed jobs": "Confirmed",
};

export function pageLabel(name: string) {
  return jobPageLabels[name] ?? name;
}
