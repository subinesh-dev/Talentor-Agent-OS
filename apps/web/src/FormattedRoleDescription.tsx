type DescBlock =
  | { kind: "meta"; items: Array<{ key: string; value: string }> }
  | { kind: "heading"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "paragraph"; text: string };

const META_LABEL_RE =
  /^(Position Title|Job Title|Role Title|Level|Grade|Reporting to|Reports to|Geographical Location|Job Location|Work Location|Location|Department|Employment Type|Compensation|Salary)\s*:?\s*$/i;

const KNOWN_HEADING_RE =
  /^(?:Job Overview|Duties\s*&\s*Responsibilities|Duties and Responsibilities|Responsibilities|Job Description|Key Responsibilities|Qualifications|Requirements|Education|Experience|Skills|Critical Competencies|Behavioral Competencies(?:\s+Proficiency Level)?|Functional Competencies(?:\s+Proficiency Level)?|Anti Bribery Management Systems\s*\(ABMS\)|Business Unit and Financial Management|Process and Team Management|About the Role|What We Offer)$/i;

const BULLET_RE = /^(?:[•●◦▪▫–—*-]|[\uE000-\uF8FF\uFFFD]+)\s+(.+)$/;
const ALPHA_ITEM_RE = /^(?:[a-z]\.|[0-9]{1,2}[.)])\s+(.+)$/i;

function normalizeDescriptionText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/<\/?(?:li|p|br|div|tr|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[\uE000-\uF8FF\uFFFD]+/g, (match, offset, full) => {
      const prev = offset > 0 ? full[offset - 1] : "\n";
      return prev === "\n" ? "• " : " ";
    });
}

function isHeadingLine(line: string, nextLine?: string): boolean {
  if (KNOWN_HEADING_RE.test(line)) return true;
  if (line.length < 3 || line.length > 70) return false;
  if (/[.,;:!?]$/.test(line)) return false;
  if (BULLET_RE.test(line) || ALPHA_ITEM_RE.test(line)) return false;
  if (!nextLine) return false;
  const words = line.split(/\s+/);
  if (words.length > 8) return false;
  const capitalized = words.filter((w) => /^[A-Z(&]/.test(w)).length;
  return capitalized >= Math.ceil(words.length * 0.65);
}

function parseRoleDescription(raw: string): DescBlock[] {
  const lines = normalizeDescriptionText(raw)
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .filter(Boolean);

  const blocks: DescBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const next = lines[i + 1];

    // 1. Metadata key-value pairs (e.g. "Position Title" followed by "Manager - Operations")
    if (
      META_LABEL_RE.test(line) &&
      next &&
      !META_LABEL_RE.test(next) &&
      !BULLET_RE.test(next) &&
      !KNOWN_HEADING_RE.test(next)
    ) {
      const metaItems: Array<{ key: string; value: string }> = [];
      while (i < lines.length) {
        const k = lines[i];
        const v = lines[i + 1];
        if (
          META_LABEL_RE.test(k) &&
          v &&
          !META_LABEL_RE.test(v) &&
          !BULLET_RE.test(v) &&
          !KNOWN_HEADING_RE.test(v)
        ) {
          metaItems.push({ key: k.replace(/:$/, ""), value: v });
          i += 2;
        } else {
          break;
        }
      }
      blocks.push({ kind: "meta", items: metaItems });
      continue;
    }

    // 2. Bullet or numbered/lettered list items (merging soft line wraps)
    const bulletMatch = line.match(BULLET_RE) || line.match(ALPHA_ITEM_RE);
    if (bulletMatch) {
      const listItems: string[] = [];
      while (i < lines.length) {
        const current = lines[i];
        const m = current.match(BULLET_RE) || current.match(ALPHA_ITEM_RE);
        if (m) {
          let itemText = m[1].trim();
          i++;
          while (i < lines.length) {
            const cont = lines[i];
            if (
              BULLET_RE.test(cont) ||
              ALPHA_ITEM_RE.test(cont) ||
              META_LABEL_RE.test(cont) ||
              isHeadingLine(cont, lines[i + 1])
            ) {
              break;
            }
            itemText += (itemText.endsWith("-") ? "" : " ") + cont;
            i++;
          }
          listItems.push(itemText);
        } else {
          break;
        }
      }
      blocks.push({ kind: "list", items: listItems });
      continue;
    }

    // 3. Section headings
    if (isHeadingLine(line, next)) {
      blocks.push({ kind: "heading", text: line.replace(/:$/, "") });
      i++;
      continue;
    }

    // 4. Paragraph (merge soft-wrapped PDF lines until next heading/list/meta)
    let para = line;
    i++;
    while (i < lines.length) {
      const cont = lines[i];
      if (
        BULLET_RE.test(cont) ||
        ALPHA_ITEM_RE.test(cont) ||
        META_LABEL_RE.test(cont) ||
        isHeadingLine(cont, lines[i + 1])
      ) {
        break;
      }
      para += (para.endsWith("-") ? "" : " ") + cont;
      i++;
    }
    blocks.push({ kind: "paragraph", text: para });
  }

  return blocks;
}

export function FormattedRoleDescription({ text }: { text: string }) {
  const blocks = parseRoleDescription(text);
  return (
    <div className="record-description-content">
      {blocks.map((block, index) => {
        if (block.kind === "meta") {
          return (
            <dl key={index} className="role-desc-meta">
              {block.items.map((item) => (
                <div key={item.key}>
                  <dt>{item.key}</dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
          );
        }
        if (block.kind === "heading") {
          return (
            <h4 key={index} className="role-desc-heading">
              {block.text}
            </h4>
          );
        }
        if (block.kind === "list") {
          return (
            <ul key={index} className="role-desc-list">
              {block.items.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="role-desc-para">
            {block.text}
          </p>
        );
      })}
    </div>
  );
}
