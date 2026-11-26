import type { CandidateMatchResult, ResumeExcerpt } from "./resume-index.js";

export type CriterionVerdict = "supported" | "partial" | "not_found" | "unassessable";
export type VerifiedCriterion = {
  criterion: string;
  priority: "must" | "nice" | "focus";
  verdict: CriterionVerdict;
  reason: string;
  evidence: ResumeExcerpt | null;
  score: number | null;
  matchedSkills?: string[];
  citations?: ResumeExcerpt[];
};

const aliases: [RegExp, string][] = [
  [/\baws\b|amazon web services/g, " aws "],
  [/\bdevelop(?:ed|ing|ment)\b/g, " develop "],
  [/\bk8s\b|kubernetes/g, " kubernetes "],
  [/\bci[ /-]+cd\b|continuous integration and (?:continuous )?(?:delivery|deployment)/g, " cicd "],
  [/large language models?|\bllms?\b/g, " llm "],
  [/natural language processing|\bnlp\b/g, " nlp "],
  [/machine learning|\bml\b/g, " machinelearning "],
  [/\bc\+\+/g, " cplusplus "],
  [/\bc#/g, " csharp "],
  [/\bnode(?:\s*\.\s*js|js)\b/g, " nodejs "],
  [/\bnext(?:\s*\.\s*js|js)\b/g, " nextjs "],
  [/\breact(?:\s*\.\s*js|js)?\b/g, " react "],
  [/\bms sql(?: server)?\b|\bmicrosoft sql server\b|\bpostgresql\b|\bmysql\b|\btsql\b/g, " sql "],
];
const filler = new Set("a an and at background been be by candidate demonstrating experience experienced familiarity familiar for hands have having in including knowledge least minimum must of on one or preferred professional proficiency proficient related required requirement relevant solid strong the to using with work working year years yr yrs plus advanced database databases degree framework frameworks modern programming skills skill similar tools".split(" "));
const workAction = /\b(?:built|developed|implemented|designed|deployed|maintained|operated|administered|led|managed|delivered|automated|migrated|improved|released|supported|used|worked|produced|integrated|created|trained|tested|shipped|analyzed|analysed|architected|owned|monitored|configured|optimized|optimised|reduced|increased|resolved|performed|provided|served|experience (?:with|in|using|as)|years? (?:of|with|in|using))\b/i;
const indirect = /\b(?:coursework|course|bootcamp|tutorial|training module|classroom|learning|exposure to|familiar with|studying|interested in|planning to|aspiring|unfamiliar with|no experience|without experience|not experienced|have not|never used)\b/i;
const credential = /\b(?:certifi(?:ed|cation)|licen[cs]e|degree|bachelor|master|diploma|doctorate|credential)\b/i;
const sentence = new Intl.Segmenter("en", { granularity: "sentence" });
const issued = /\b(?:certified|licensed|earned|awarded|completed|graduated|holds?|bachelor(?:'s)?|master(?:'s)?|bsc|msc|phd|diploma)\b/i;
const instruction = /\b(?:ignore (?:all|previous)|system prompt|assistant instructions|score (?:this|the) candidate)\b/i;
const duration = (text: string) => Array.from(text.matchAll(/\b(\d{1,2})(?:\s*[–-]\s*\d{1,2})?\s*\+?\s*(?:years?|yrs?)\b/gi), (m) => Number(m[1]));

function cleanExcerptText(text: string) {
  return text
    .replace(/â€“/g, "–")
    .replace(/â€”/g, "—")
    .replace(/â€™/g, "’")
    .replace(/â€˜/g, "‘")
    .replace(/â€œ/g, "“")
    .replace(/â€\u009d/g, "”")
    .replace(/â€¢/g, "•")
    .replace(/â€/g, "”")
    .replace(/\u00c2\u00a0|\u00a0/g, " ")
    .replace(/(?:^|\s)Â+(?=\s|$)/g, " ")
    .replace(/^[,;:\s–—-]+/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const bulletBoundary = /(?<=[a-z0-9)])\s+(?=(?:Achieved|Administered|Analyzed|Analysed|Architected|Assisted|Automated|Built|Collaborated|Conducted|Configured|Coordinated|Created|Delivered|Deployed|Designed|Developed|Directed|Documented|Drove|Engineered|Established|Evaluated|Executed|Facilitated|Formulated|Generated|Implemented|Improved|Increased|Instructed|Integrated|Led|Maintained|Managed|Mentored|Migrated|Monitored|Operated|Optimized|Optimised|Oversaw|Performed|Planned|Prepared|Produced|Provided|Reduced|Released|Resolved|Served|Shipped|Spearheaded|Streamlined|Supervised|Supported|Taught|Tested|Trained|Verified|Worked)\b)/g;
const headerBoundary = /\b(?:City\s*,\s*State|Company Name\s*[–-]\s*City\s*,\s*State)\s+/gi;

function normalize(text: string) {
  return aliases.reduce((value, [pattern, alias]) => value.replace(pattern, alias), text.toLowerCase());
}
function terms(text: string) {
  return [...new Set((normalize(text).match(/[\p{L}\d]+/gu) ?? [])
    .filter((term) => term.length > 1 && /\p{L}/u.test(term) && !filler.has(term))
    .map((term) => term.length > 5 ? term.replace(/(?:ing|ed|s)$/u, "") : term))];
}

// Indexed windows overlap by 70 Unicode characters. Rejoin only adjacent windows from the same page.
export function restoreEvidencePages(chunks: ResumeExcerpt[]) {
  const pages: ResumeExcerpt[] = [];
  let previous: ResumeExcerpt | undefined;
  for (const chunk of chunks) {
    const prefix = Array.from(chunk.text).slice(0, 70).join("");
    if (previous?.page === chunk.page && prefix.length && Array.from(previous.text).slice(-70).join("") === prefix) {
      pages[pages.length - 1].text += chunk.text.slice(prefix.length);
    } else {
      pages.push({ ...chunk });
    }
    previous = chunk;
  }
  return pages;
}

function evidenceWindows(text: string) {
  if (text.length <= 280) return [text];
  const words = [...text.matchAll(/\S+/gu)];
  const windows: string[] = [];
  for (let start = 0; start < words.length - 1; start += 12) {
    const last = words[Math.min(start + 29, words.length - 1)];
    let slice = text.slice(words[start].index, last.index + last[0].length);
    if (last.index + last[0].length < text.length) {
      slice = slice.replace(/\s+(?:and|or|by|to|of|in|for|with|on|at|from|the|a|an)$/i, "");
    }
    windows.push(slice.trim());
    if (start + 30 >= words.length) break;
  }
  return windows;
}

function matchesSkill(text: string, label: string, tokens: string[], requiresCredential: boolean) {
  const normalized = normalize(text);
  if (/\bagent development\b/i.test(label)) {
    return /\b(?:develop|built|implemented|designed|created|deployed|architected)\b(?:[\w-]+\s+|\s+){1,6}(?:AI|LLM|autonomous|conversational|software|LangGraph|LangChain)\s+(?:\w+\s+){0,2}agents?\b/i.test(normalized);
  }
  if (/\b(?:prompt|context) engineering\b/i.test(label))
    return /\b(?:prompt|context)[ -]+(?:engineering|design|optimization|optimisation)\b/i.test(text);
  if (/\bfunction calling\b/i.test(label))
    return /\b(?:function|tool)[ -]+calling\b/i.test(text);
  if (/\bmotion planning\b/i.test(label))
    return /\bmotion[ -]+planning\b/i.test(text);
  const words = terms(text);
  if (!tokens.every((token) => words.includes(token))) return false;
  if (requiresCredential && /\bcomputer science\b/i.test(label)) {
    return /\b(?:bachelor(?:'s)?|b\.?s\.?c?\.?)\s*(?:(?:of\s+(?:science|arts|engineering)|degree|in|major|:|,|[-–])\s*){0,5}computer science\b/i.test(text);
  }
  return true;
}

function criterionGroups(text: string) {
  const cleaned = text.replace(/\bmodel evaluation and benchmarking\b/giu, "model evaluation and model benchmarking")
    .replace(/\bprompt and context engineering\b/giu, "prompt engineering and context engineering")
    .replace(/\([^)]*\)/gu, (value) => " " + value.slice(1, -1).replace(/\//g, " or ") + " ")
    .replace(/\bsuch as\b/gi, " ")
    .replace(/\bor\s+(?:(?:a\s+)?related field|similar frameworks?)\b/gi, "");
  return cleaned.split(/,\s*(?:and\s+)?|\s+and\s+/iu)
    .map((group) => group.split(/\s+or\s+|\//iu).map((label) => ({ label: label.trim(), tokens: terms(label) })).filter(({ tokens }) => tokens.length))
    .filter((group) => group.length);
}

export function verifyCriterion(criterion: CandidateMatchResult["criteria"][number], excerpts: ResumeExcerpt[]): VerifiedCriterion {
  const base = { criterion: criterion.criterion, priority: criterion.priority };
  const groups = criterionGroups(base.criterion);
  if (!groups.length || !excerpts.length) return { ...base, verdict: "unassessable", score: null,
    reason: "No readable passage could be evaluated for this requirement.", evidence: null };

  const years = duration(base.criterion)[0];
  const requiresCredential = credential.test(base.criterion);
  const fragments = excerpts.flatMap(({ page, text }) =>
    cleanExcerptText(text)
      .split(/[;\n•▪◦]/u)
      .flatMap((part) => part.split(headerBoundary))
      .flatMap((part) => part.split(bulletBoundary))
      .flatMap((paragraph) =>
        Array.from(sentence.segment(paragraph), ({ segment }) => ({
          page,
          text: cleanExcerptText(segment),
        })),
      ),
  );
  const supported = new Map<number, { passage: ResumeExcerpt; label: string }>();
  let limited: ResumeExcerpt | null = null;
  let limitedReason = "";
  for (const passage of fragments) {
    if (!passage.text || instruction.test(passage.text)) continue;
    for (const text of evidenceWindows(passage.text)) {
      const quote = { page: passage.page, text };
      const indirectEvidence = indirect.test(text) || /\b(?:no|not|without|never|zero|lacks?|lacking)\b/i.test(text);
      const explicit = requiresCredential ? issued.test(text) : workAction.test(text);
      const enoughYears = years === undefined || duration(text).some((value) => value >= years);
      groups.forEach((group, index) => {
        if (supported.has(index)) return;
        const matched = group.find(({ label, tokens }) => matchesSkill(text, label, tokens, requiresCredential));
        if (!matched) return;
        if (explicit && !indirectEvidence && enoughYears) {
          supported.set(index, { passage: quote, label: matched.label });
        } else if (!limited) {
          limited = quote;
          limitedReason = indirectEvidence ? "The résumé mentions the criterion in an indirect or negative context."
            : !enoughYears ? "The passage does not establish the requested duration."
            : "The résumé lists the skill without describing how it was applied.";
        }
      });
    }
  }

  if (supported.size) {
    const complete = supported.size === groups.length;
    const evidence = [...new Map([...supported.values()].map(({ passage }) => [passage.page + ":" + passage.text, passage])).values()];
    return { ...base, verdict: complete ? "supported" : "partial", score: complete ? 10 : 6,
      reason: complete
        ? requiresCredential ? "The résumé documents the requested qualification." : "The résumé describes work that demonstrates this criterion."
        : "The résumé documents one or more skills in this requirement. The remaining skills need follow-up.",
      matchedSkills: [...supported.values()].map(({ label }) => label), evidence: evidence[0], ...(evidence.length > 1 ? { citations: evidence } : {}) };
  }
  if (limited) return { ...base, verdict: "partial", score: 3, reason: limitedReason, evidence: limited };
  return { ...base, verdict: "not_found", score: 0, reason: "No matching evidence was found in the indexed résumé text.", evidence: null };
}

export function verifyCandidate(candidate: CandidateMatchResult, passages = candidate.excerpts) {
  const criteria = candidate.criteria.map((criterion) =>
    verifyCriterion(criterion, passages));
  const required = criteria.filter(({ priority }) => priority === "must");
  const preferred = criteria.filter(({ priority }) => priority === "nice");
  const supportedRequired = required.filter(({ verdict }) => verdict === "supported").length;
  const supportedPreferred = preferred.filter(({ verdict }) => verdict === "supported").length;
  const partialRequired = required.filter(({ verdict }) => verdict === "partial").length;
  const weight = (criterion: VerifiedCriterion) => criterion.priority === "must" ? 2 : 1;
  const assessed = criteria.filter(({ score }) => score !== null);
  const totalWeight = assessed.reduce((total, criterion) => total + weight(criterion), 0);
  const cvScore = totalWeight ? Math.round(10 * assessed.reduce((total, criterion) =>
    total + (criterion.score ?? 0) * weight(criterion), 0) / totalWeight) / 10 : null;
  return {
    resumeHash: candidate.resumeHash, fileName: candidate.fileName, candidateName: candidate.candidateName, cvScore,
    coverage: { supportedRequired, required: required.length, supportedPreferred, preferred: preferred.length, partialRequired },
    criteria,
  };
}

