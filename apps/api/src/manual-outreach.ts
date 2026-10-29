/** Prepare manual outreach links only from a reviewed draft and verified evidence. */
export function manualOutreach(approval: any, job: any) {
  if (!approval || approval.status !== "approved" || approval.kind !== "client_email_draft")
    throw Object.assign(new Error("An approved client draft is required"), { status: 409 });
  const result: { draft: string; actions: { label: string; url: string }[] } = { draft: approval.draft, actions: [] };
  const snapshot = approval.evidence?.contactSnapshot;
  if (!job || !approval.evidence?.contactVerified || job.contactVerification !== "Verified by recruiter" || !snapshot || !job.contactEvidenceUrl || snapshot.evidenceUrl !== job.contactEvidenceUrl || snapshot.email !== (job.contactEmail || "") || snapshot.profileUrl !== (job.contactProfileUrl || "") || (snapshot.phone ?? "") !== (job.contactPhone || "") || (snapshot.whatsapp ?? false) !== (job.contactWhatsApp === true)) return result;
  if (typeof job.contactEmail === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(job.contactEmail)) {
    const lines = String(approval.draft).split("\n");
    const subject = lines[0]?.startsWith("Subject: ") ? lines.shift()!.slice(9) : "Vacancy enquiry";
    result.actions.push({label: "Open email draft", url: `mailto:${encodeURIComponent(job.contactEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n").trim())}`});
  }
  try {
    const profile = new URL(job.contactProfileUrl);
    if (profile.protocol === "https:" && !profile.username && !profile.password && !profile.port && (profile.hostname === "linkedin.com" || profile.hostname === "www.linkedin.com") && /^\/in\/[a-z0-9%-]+\/?$/i.test(profile.pathname))
      result.actions.push({label: "Open LinkedIn profile", url: profile.href});
  } catch { /* No verified, supported profile link. */ }
  if (snapshot.whatsapp === true && /^\+[1-9][0-9]{7,14}$/.test(snapshot.phone))
    result.actions.push({label: "Open WhatsApp draft", url: `https://wa.me/${snapshot.phone.slice(1)}?text=${encodeURIComponent(approval.draft)}`});
  return result;
}
