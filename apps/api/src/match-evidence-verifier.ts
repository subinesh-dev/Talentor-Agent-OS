import type { CandidateMatchResult, ResumeExcerpt } from "./resume-index.js";
import {
  classifyEvidenceStrength,
  mapEvidenceState,
  type EvidenceState,
  type EvidenceStrength,
} from "./match-evaluation.js";

export type CriterionVerdict = "supported" | "partial" | "not_found" | "unassessable";
export type VerifiedCriterion = {
  criterion: string;
  priority: "must" | "nice" | "focus";
  verdict: CriterionVerdict;
  evidenceState?: EvidenceState;
  evidenceStrength?: EvidenceStrength;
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
  [/\bevaluat(?:e|ed|es|ing|ion|ions)\b/g, " evaluation "],
  [/\bbenchmark(?:ed|ing|s)?\b/g, " benchmark "],
  [/\bquantiz(?:e|ed|ing|ation)\b|\bquantis(?:e|ed|ing|ation)\b/g, " quantisation "],
  [/\b(?:computer vision|opencv)\b/g, " computervision "],
  [/\bc\+\+/g, " cplusplus "],
  [/\bc#/g, " csharp "],
  [/\bnode(?:\s*\.\s*js|js)\b/g, " nodejs "],
  [/\bnext(?:\s*\.\s*js|js)\b/g, " nextjs "],
  [/\breact(?:\s*\.\s*js|js)?\b/g, " react "],
  [/\bms sql(?: server)?\b|\bmicrosoft sql server\b|\bpostgresql\b|\bmysql\b|\btsql\b/g, " sql "],
];
const filler = new Set("a an and at background been be by candidate demonstrating experience experienced familiarity familiar for hands have having in including knowledge least minimum must of on one or preferred professional proficiency proficient related required requirement relevant solid strong the to using with work working year years yr yrs plus advanced database databases degree framework frameworks modern programming skills skill similar tools".split(" "));
const workAction = /\b(?:built|developed|implemented|designed|deployed|maintained|operated|administered|led|managed|delivered|automated|migrated|improved|released|supported|used|worked|produced|integrated|created|trained|tested|shipped|analyzed|analysed|architected|owned|monitored|configured|optimized|optimised|reduced|increased|resolved|performed|provided|served|evaluated|benchmarked|packaged|ran|fine[- ]?tuned)\b/i;
const experienceClaim = /\b(?:experience (?:with|in|using|as)|years? (?:of|with|in|using))\b/i;
const indirect = /\b(?:coursework|course|bootcamp|tutorial|training module|classroom|learning (?:to|about)|exposure to|familiar with|studying|interested in|planning to|aspiring|unfamiliar with|no experience|without experience|not experienced|have not|never used)\b/i;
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

const achievementVerbs = "Achieved|Administered|Analyzed|Analysed|Architected|Assisted|Automated|Benchmarked|Built|Collaborated|Conducted|Configured|Coordinated|Created|Delivered|Deployed|Designed|Developed|Directed|Documented|Drove|Engineered|Established|Evaluated|Executed|Facilitated|Fine[- ]?tuned|Formulated|Generated|Implemented|Improved|Increased|Instructed|Integrated|Led|Maintained|Managed|Mentored|Migrated|Monitored|Operated|Optimized|Optimised|Oversaw|Packaged|Performed|Planned|Prepared|Produced|Provided|Ran|Reduced|Released|Resolved|Served|Shipped|Spearheaded|Streamlined|Supervised|Supported|Taught|Tested|Trained|Verified|Worked";
const achievementStart = new RegExp("^(?:" + achievementVerbs + ")\\b");
const legacyBulletBoundary = new RegExp("(?<=[a-z0-9)])\\s+(?=(?:" + achievementVerbs + ")\\b)", "g");
const listMarker = /^\s*(?:[-*]\s+|\d{1,2}[.)]\s+|[•▪◦●‣∙]\s*)/u;
const sectionHeading = /^(?:professional summary|summary|profile|contact(?: details)?|key achievements|(?:technical )?skills|(?:work |professional |relevant )?experience|education|projects|certifications|interests|references)\s*:?$/i;
const roleDates = /(?:^|\s)(?:\d{1,2}\/)?(?:19|20)\d{2}\s*(?:[–—-]|to)\s*(?:(?:\d{1,2}\/)?(?:19|20)\d{2}|present|current)\s*$/i;
const pageFooter = /^(?:fictional résumé for testing\s+|page\s+)?\d+\s*\/\s*\d+$/i;
const danglingTail = /\b(?:and|or|by|to|of|in|for|with|on|at|from|the|using|across|including|between|through|a|an|as|via)\s*[,;:]?$/i;
const headerBoundary = /\b(?:City\s*,\s*State|Company Name\s*[–-]\s*City\s*,\s*State)\s+/gi;

function normalize(text: string) {
  return aliases.reduce((value, [pattern, alias]) => value.replace(pattern, alias), text.toLowerCase());
}
function terms(text: string) {
  return [...new Set((normalize(text).match(/[\p{L}\d]+/gu) ?? [])
    .filter((term) => term.length > 1 && /\p{L}/u.test(term) && !filler.has(term))
    .map((term) => term.length > 5 ? term.replace(/(?:ing|ed|s)$/u, "") : term))];
}

// Retrieve with overlapping windows, but verify and quote the restored page in reading order.
export function restoreEvidencePages(chunks: ResumeExcerpt[]) {
  const pages = new Map<number, string>();
  const unreadable = new Set<number>();
  let previous: ResumeExcerpt | undefined;
  for (const chunk of chunks) {
    if (previous?.page === chunk.page) {
      const prefix = Array.from(chunk.text).slice(0, 70).join("");
      if (!prefix || Array.from(previous.text).slice(-70).join("") !== prefix) unreadable.add(chunk.page);
      else pages.set(chunk.page, pages.get(chunk.page) + chunk.text.slice(prefix.length));
    } else if (pages.has(chunk.page)) {
      unreadable.add(chunk.page);
    } else {
      pages.set(chunk.page, chunk.text);
    }
    previous = chunk;
  }
  return Array.from(pages, ([page, text]) => ({ page, text })).filter(({ page }) => !unreadable.has(page));
}

export function evidencePassages({ page, text }: ResumeExcerpt) {
  const lines = text.replace(/\r\n?/g, "\n").replace(/(â€¢|[•▪◦●‣∙])/gu, "\n•").split("\n");
  const paragraphs: string[] = [];
  let paragraph = "";
  const finish = () => {
    if (paragraph) paragraphs.push(paragraph);
    paragraph = "";
  };
  for (const line of lines) {
    const value = cleanExcerptText(line.replace(listMarker, ""));
    const bullet = listMarker.test(line);
    const startsAchievement = achievementStart.test(value);
    const continues = danglingTail.test(paragraph);
    const employerHeader = !bullet && !startsAchievement && !continues && roleDates.test(value);
    if (!value || (!bullet && sectionHeading.test(value)) || employerHeader || pageFooter.test(value)) {
      finish();
      continue;
    }
    if (bullet || (startsAchievement && !continues)) finish();
    paragraph = paragraph ? paragraph + " " + value : value;
  }
  finish();
  return paragraphs
    .flatMap((value) => {
      const sections = value.split(headerBoundary);
      const sentences = sections.flatMap(section => Array.from(sentence.segment(section), ({ segment }) => segment));
      return lines.length === 1 && sections.length > 1
        ? sentences.flatMap((quote) => quote.split(legacyBulletBoundary))
        : sentences;
    })
    .map(cleanExcerptText)
    .filter((quote) => quote.length > 0 && quote.length <= 1200 && !danglingTail.test(quote))
    .map((text) => ({ page, text }));
}

const modelDeployment = /^model deployment with docker or gpu inference$/i;
const fineTuning = /\bfine[- ]?tun(?:e|ed|es|ing)\b/i;

function matchesSkill(text: string, label: string, tokens: string[], requiresCredential: boolean) {
  if (modelDeployment.test(label)) {
    return /\b(?:deployed|deploying|deployment|packaged|served|serving|ran|running|operated|hosted|released)\b/i.test(text)
      && /\b(?:models?|inference|vllm|llms?)\b/i.test(text) && /\b(?:docker|gpus?)\b/i.test(text);
  }
  if (fineTuning.test(label) && /\bopen[- ]weights?\b/i.test(label)) {
    return fineTuning.test(text) && /\bopen[- ]weights?\b/i.test(text);
  }
  const normalized = normalize(text);
  if (/\bagent development\b/i.test(label)) {
    return /\b(?:develop|built|implemented|designed|created|deployed|architected)\b(?:[\w-]+\s+|\s+){1,6}(?:AI|LLM|autonomous|conversational|software|LangGraph|LangChain)\s+(?:\w+\s+){0,2}agents?\b/i.test(normalized);
  }
  if (/\bprompt engineering\b/i.test(label))
    return /\bprompt[ -]+(?:engineering|design|optimization|optimisation)\b/i.test(text);
  if (/\bcontext engineering\b/i.test(label))
    return /\bcontext[ -]+(?:engineering|design|optimization|optimisation)\b/i.test(text);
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
  if (modelDeployment.test(text.trim())) return [[{ label: text.trim(), tokens: terms(text) }]];
  const cleaned = text.replace(/\bmodel evaluation and benchmarking\b/giu, "model evaluation and model benchmarking")
    .replace(/\bprompt and context engineering\b/giu, "prompt engineering and context engineering")
    .replace(/\([^)]*\)/gu, (value) => " " + value.slice(1, -1).replace(/\//g, " or ") + " ")
    .replace(/\bsuch as\b/gi, " ")
    .replace(/,\s+or\s+/gi, " or ")
    .replace(/\bor\s+(?:(?:a\s+)?related field|similar frameworks?|equivalent(?:\s+experience)?)\b/gi, "");
  return cleaned.split(/,\s*(?:and\s+)?|\s+and\s+/iu)
    .map((group) => group.split(/\s+or\s+|\//iu).map((label) => ({ label: label.trim(), tokens: terms(label) })).filter(({ tokens }) => tokens.length))
    .filter((group) => group.length);
}

export function verifyCriterion(criterion: CandidateMatchResult["criteria"][number], excerpts: ResumeExcerpt[]): VerifiedCriterion {
  const base = { criterion: criterion.criterion, priority: criterion.priority };
  const groups = criterionGroups(base.criterion);
  if (!groups.length || !excerpts.length) return { ...base, verdict: "unassessable", evidenceState: "unknown", score: null,
    reason: "No readable passage could be evaluated for this requirement.", evidence: null };

  const years = duration(base.criterion)[0];
  const requiresCredential = credential.test(base.criterion);
  const fragments = excerpts.flatMap(evidencePassages);
  const supported = new Map<number, { passage: ResumeExcerpt; label: string; direct: boolean; strength: EvidenceStrength }>();
  let limited: ResumeExcerpt | null = null;
  let limitedReason = "";
  let limitedContradicted = false;
  let limitedStrength: EvidenceStrength = "none";
  for (const passage of fragments) {
    if (!passage.text || instruction.test(passage.text)) continue;
    const strength = classifyEvidenceStrength(passage.text);
    const hasExplicitNegation = /\b(?:no|not|without|never|zero|lacks?|lacking)\b/i.test(passage.text);
    const contradicted = strength === "contradicted" || hasExplicitNegation;
    const indirectEvidence = indirect.test(passage.text) || contradicted;
    const isGenericBoilerplate = !requiresCredential && strength === "generic_duty" && !/\b(?:led|managed|directed|built|designed|implemented|delivered|launched|architected|achieved|increased|reduced|improved|resolved|automated|scaled)\b/i.test(passage.text);
    const direct = requiresCredential ? issued.test(passage.text) : workAction.test(passage.text) && !isGenericBoilerplate;
    const explicit = direct || (!requiresCredential && experienceClaim.test(passage.text) && !isGenericBoilerplate);
    const enoughYears = years === undefined || duration(passage.text).some((value) => value >= years);
    groups.forEach((group, index) => {
      const previous = supported.get(index);
      if (previous && (previous.direct || !direct)) return;
      const matched = group.find(({ label, tokens }) => matchesSkill(passage.text, label, tokens, requiresCredential));
      if (!matched) return;
      if (explicit && !indirectEvidence && enoughYears) {
        supported.set(index, { passage, label: modelDeployment.test(matched.label) ? "Model deployment" : matched.label, direct, strength });
      } else if (!limited) {
        limited = passage;
        limitedContradicted = contradicted;
        limitedStrength = strength;
        limitedReason = contradicted ? "The résumé explicitly contradicts or lacks this requirement."
          : indirectEvidence ? "The résumé mentions the criterion in an indirect context."
          : !enoughYears ? "The passage does not establish the requested duration."
          : isGenericBoilerplate ? "The résumé states generic duties without demonstrating personal achievement."
          : "The résumé lists the skill without describing how it was applied.";
      }
    });
  }

  if (supported.size) {
    const complete = supported.size === groups.length;
    const evidence = [...new Map([...supported.values()].map(({ passage }) => [passage.page + ":" + passage.text, passage])).values()];
    const verdict = complete ? "supported" : "partial";
    const firstStrength = [...supported.values()][0]?.strength ?? "achievement";
    return { ...base, verdict, evidenceState: verdict, evidenceStrength: firstStrength, score: complete ? 10 : 6,
      reason: complete
        ? requiresCredential ? "The résumé documents the requested qualification." : "The résumé describes work that demonstrates this criterion."
        : "The résumé documents one or more skills in this requirement. The remaining skills need follow-up.",
      matchedSkills: [...supported.values()].map(({ label }) => label), evidence: evidence[0], ...(evidence.length > 1 ? { citations: evidence } : {}) };
  }
  if (limited) {
    return {
      ...base,
      verdict: "partial",
      evidenceState: limitedContradicted ? "contradicted" : "partial",
      evidenceStrength: limitedStrength,
      score: 0,
      reason: limitedReason,
      evidence: limited,
    };
  }
  return { ...base, verdict: "not_found", evidenceState: "unknown", evidenceStrength: "none", score: 0, reason: "No matching evidence was found in the indexed résumé text.", evidence: null };
}

export function verifyCandidate(candidate: CandidateMatchResult, passages = candidate.excerpts) {
  const criteria = candidate.criteria.map((criterion) =>
    verifyCriterion(criterion, passages));
  return scoreVerifiedCandidate(candidate, criteria);
}

export function scoreVerifiedCandidate(candidate: CandidateMatchResult, criteria: VerifiedCriterion[]) {
  const required = criteria.filter(({ priority }) => priority === "must");
  const preferred = criteria.filter(({ priority }) => priority === "nice");
  const supportedRequired = required.filter(({ verdict }) => verdict === "supported").length;
  const supportedPreferred = preferred.filter(({ verdict }) => verdict === "supported").length;
  const partialRequired = required.filter(({ verdict, matchedSkills }) => verdict === "partial" && matchedSkills?.length).length;
  const unknownCount = criteria.filter((criterion) =>
    (criterion.evidenceState ?? mapEvidenceState(criterion.verdict, criterion.reason)) === "unknown"
  ).length;
  const contradictedCount = criteria.filter((criterion) =>
    (criterion.evidenceState ?? mapEvidenceState(criterion.verdict, criterion.reason)) === "contradicted"
  ).length;
  const weight = (criterion: VerifiedCriterion) => criterion.priority === "must" ? 2 : 1;
  const assessed = criteria.filter(({ score }) => score !== null);
  const totalWeight = assessed.reduce((total, criterion) => total + weight(criterion), 0);
  const cvScore = totalWeight ? Math.round(10 * assessed.reduce((total, criterion) =>
    total + (criterion.score ?? 0) * weight(criterion), 0) / totalWeight) / 10 : null;
  return {
    resumeHash: candidate.resumeHash, fileName: candidate.fileName, candidateName: candidate.candidateName, cvScore,
    coverage: {
      supportedRequired,
      required: required.length,
      supportedPreferred,
      preferred: preferred.length,
      partialRequired,
      unknownCount,
      contradictedCount,
    },
    criteria,
  };
}

export function summarizeVerifiedMatch(candidate: Pick<ReturnType<typeof verifyCandidate>, "criteria" | "coverage">) {
  const { required, supportedRequired, supportedPreferred } = candidate.coverage;
  const documented = candidate.criteria.filter(({ evidence, matchedSkills }) => evidence && matchedSkills?.length);
  const partialRequired = documented.filter(({ priority, verdict }) => priority === "must" && verdict === "partial").length;
  const fit = required > 0 && supportedRequired === required ? "required_covered"
    : supportedRequired > 0 || partialRequired > 0 ? "partial_fit"
    : supportedPreferred > 0 || documented.some(({ priority }) => priority === "nice") ? "preferred_only"
    : "limited_evidence";
  const skills = [...new Map(documented.flatMap(({ matchedSkills }) => matchedSkills ?? [])
    .map((skill) => [skill.toLowerCase(), skill])).values()];
  return { fit, partialRequired, skills };
}
