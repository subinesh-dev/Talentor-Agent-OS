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

export function hasJobContact(data: Record<string, any> | undefined): boolean {
  return Boolean(
    data?.vacancyConfirmed === true ||
    (typeof data?.contactEmail === "string" && data.contactEmail.trim()) ||
    (typeof data?.email === "string" && data.email.trim()) ||
    (typeof data?.contactPhone === "string" && data.contactPhone.trim()) ||
    (typeof data?.phone === "string" && data.phone.trim()),
  );
}
