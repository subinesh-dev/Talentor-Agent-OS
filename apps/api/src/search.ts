import type { Express } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, type Database, type Sql } from "./db.js";
import { requireRole } from "./auth.js";
import { csv } from "./sheets.js";
type User = { id: string; role: string };
const error = (message: string, status = 400): never => {
  throw Object.assign(new Error(message), { status });
};
const text = (min = 0, max = 4000) => z.string().trim().min(min).max(max);
const url = z
  .union([
    z.literal(""),
    z
      .url()
      .max(2000)
      .refine((v) => v.startsWith("https://"), "Use an HTTPS evidence URL"),
  ])
  .default("");
const criterion = z
  .object({
    id: text(1, 80).regex(/^[a-zA-Z0-9_-]+$/),
    title: text(2, 160),
    description: text(0, 800).default(""),
    weight: z.number().int().min(1).max(5).default(1),
  })
  .strict();
const brief = z
  .object({
    client_id: text(1, 100),
    title: text(3, 200),
    search_type: z.enum(["executive", "professional", "standard"]),
    business_objectives: text(10),
    success_criteria: text(10),
    competencies: z.array(criterion).min(1).max(20),
    compensation: text(0, 500).default(""),
    confidentiality: z.enum(["standard", "confidential"]),
    owner_id: text(1, 100),
    status: z
      .enum(["briefing", "active", "on_hold", "completed", "cancelled"])
      .default("briefing"),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.competencies.map((c) => c.id)).size === v.competencies.length,
    "Criterion IDs must be unique",
  );
const personSchema = z
  .object({
    name: text(2, 160),
    email: z.union([z.literal(""), z.email()]).default(""),
    phone: text(0, 80).default(""),
    current_company: text(0, 200).default(""),
    headline: text(0, 300).default(""),
    profile_url: url,
    source_url: url,
    source_notes: text(10),
    contact_permission: z
      .enum(["unknown", "permitted", "do_not_contact"])
      .default("unknown"),
    permission_notes: text().default(""),
  })
  .strict()
  .refine(
    (v) =>
      v.contact_permission !== "permitted" || v.permission_notes.length >= 10,
    "Document the basis for contact permission",
  )
  .refine(
    (v) =>
      (!v.email && !v.phone) ||
      !!v.source_url ||
      v.contact_permission === "permitted",
    "Contact details require published source evidence or documented permission",
  );
const applicationSchema = z
  .object({
    person_id: text(1, 100),
    evidence_summary: text().default(""),
    missing_information: text().default(""),
    share_consent: z.boolean().default(false),
    share_consent_notes: text().default(""),
  })
  .strict()
  .refine(
    (v) => !v.share_consent || v.share_consent_notes.length >= 10,
    "Record permission to share candidate information with this client",
  );
const stages = [
  "prospect",
  "longlist",
  "screening",
  "shortlist",
  "interview",
  "offer",
  "placed",
  "withdrawn",
  "not_progressing",
] as const;
const transitions: Record<string, string[]> = {
  prospect: ["longlist", "withdrawn", "not_progressing"],
  longlist: ["screening", "prospect", "withdrawn", "not_progressing"],
  screening: ["shortlist", "longlist", "withdrawn", "not_progressing"],
  shortlist: ["interview", "screening", "withdrawn", "not_progressing"],
  interview: ["offer", "shortlist", "withdrawn", "not_progressing"],
  offer: ["placed", "interview", "withdrawn", "not_progressing"],
  placed: [],
  withdrawn: ["prospect"],
  not_progressing: ["prospect"],
};
export async function access(
  tx: Sql,
  id: string,
  user: User,
  internal = false,
) {
  const m = (await tx.query("SELECT * FROM search_mandates WHERE id=$1", [id]))
    .rows[0];
  if (!m) error("Mandate not found", 404);
  if (internal) requireRole(user.role, ["admin", "recruiter"]);
  if (
    user.role !== "admin" &&
    !(
      await tx.query(
        "SELECT user_id FROM search_members WHERE mandate_id=$1 AND user_id=$2",
        [id, user.id],
      )
    ).rows.length
  )
    error("Mandate not found", 404);
  return m;
}
async function personAccess(tx: Sql, id: string, u: User) {
  requireRole(u.role, ["admin", "recruiter"]);
  const p = (
    await tx.query(
      "SELECT p.* FROM search_people p WHERE p.id=$1 AND ($2='admin' OR p.owner_id=$3 OR EXISTS(SELECT 1 FROM search_applications a JOIN search_members m ON m.mandate_id=a.mandate_id WHERE a.person_id=p.id AND m.user_id=$3))",
      [id, u.role, u.id],
    )
  ).rows[0];
  if (!p) error("Person not found", 404);
  return p;
}
async function event(
  tx: Sql,
  m: string,
  u: User,
  action: string,
  id: string,
  detail: string,
  visible = false,
) {
  await tx.query(
    "INSERT INTO search_events(mandate_id,actor_id,action,entity_id,detail,client_visible) VALUES($1,$2,$3,$4,$5,$6)",
    [m, u.id, action, id, detail, visible],
  );
  await audit(tx, u.id, action, m, detail);
}
async function locked(
  tx: Sql,
  table: string,
  id: string,
  version: number,
  user?: User,
) {
  const r = (
    await tx.query("SELECT * FROM " + table + " WHERE id=$1 FOR UPDATE", [id])
  ).rows[0];
  if (!r) error("Record not found", 404);
  if (user && r.mandate_id) await access(tx, r.mandate_id, user, true);
  if (r.version !== version)
    error("This record changed. Refresh before saving.", 409);
  return r;
}
async function excluded(tx: Sql, m: string, company: string) {
  if (
    company &&
    (
      await tx.query(
        "SELECT id FROM search_companies WHERE mandate_id=$1 AND name_key=$2 AND disposition='excluded'",
        [m, company.trim().toLowerCase()],
      )
    ).rows.length
  )
    error("This company is excluded from the mandate", 409);
}
async function validateOwner(tx: Sql, id: string) {
  if (
    !(
      await tx.query(
        "SELECT id FROM users WHERE id=$1 AND role IN ('admin','recruiter') AND password_hash<>'disabled'",
        [id],
      )
    ).rows.length
  )
    error("Choose an active recruiter or administrator as owner");
}
export function searchRoutes(app: Express, db: Database) {
  app.use("/api/search", (req, res, next) => {
    if (
      res.locals.user.role === "client" &&
      !(
        (req.method === "GET" && req.path === "/mandates") ||
        (req.method === "GET" && /^\/portal\/[^/]+$/.test(req.path)) ||
        (req.method === "POST" &&
          /^\/publications\/[^/]+\/feedback$/.test(req.path))
      )
    )
      return res.status(403).json({
        error: "Client accounts can access only assigned published reviews",
      });
    next();
  });

  app.get("/api/search/options", async (_req, res) => {
    const u = res.locals.user as User;
    requireRole(u.role, ["admin", "recruiter"]);
    const users = (
      await db.query(
        "SELECT id,name,email,role,client_record_id FROM users WHERE password_hash<>'disabled' ORDER BY name",
      )
    ).rows;
    const clients = (
      await db.query(
        "SELECT id,data->>'name' AS name FROM records WHERE kind='client' AND data->>'synthetic' IS DISTINCT FROM 'true' ORDER BY data->>'name'",
      )
    ).rows;
    const people = (
      await db.query(
        "SELECT p.* FROM search_people p WHERE $1='admin' OR p.owner_id=$2 OR EXISTS(SELECT 1 FROM search_applications a JOIN search_members m ON m.mandate_id=a.mandate_id WHERE a.person_id=p.id AND m.user_id=$2) ORDER BY p.name LIMIT 1000",
        [u.role, u.id],
      )
    ).rows;
    const intake = (
      await db.query(
        "SELECT id,data->>'name' AS name FROM records WHERE kind='candidate' AND data->>'synthetic' IS DISTINCT FROM 'true' AND NOT EXISTS(SELECT 1 FROM search_people p WHERE p.intake_record_id=records.id) ORDER BY created_at DESC LIMIT 1000",
      )
    ).rows;
    res.json({
      users,
      clients,
      people,
      intake,
      psychometrics: {
        status: "connection_required",
        message:
          "No authorised assessment provider configured. Tests and results are never generated by AI.",
      },
    });
  });
  app.get("/api/search/mandates", async (_req, res) => {
    const u = res.locals.user as User;
    const rows = (
      await db.query(
        "SELECT m.id,m.title,m.search_type,m.status,m.confidentiality,m.updated_at,m.owner_id,u.name AS owner_name,r.data->>'name' AS client_name,(SELECT count(*) FROM search_applications a WHERE a.mandate_id=m.id) AS application_count FROM search_mandates m JOIN users u ON u.id=m.owner_id JOIN records r ON r.id=m.client_id WHERE $1='admin' OR EXISTS(SELECT 1 FROM search_members mm WHERE mm.mandate_id=m.id AND mm.user_id=$2) ORDER BY m.updated_at DESC",
        [u.role, u.id],
      )
    ).rows;
    res.json(
      u.role === "client"
        ? rows.map(({ id, title, search_type, status, client_name }) => ({
            id,
            title,
            search_type,
            status,
            client_name,
          }))
        : rows,
    );
  });
  app.post("/api/search/mandates", async (req, res) => {
    const u = res.locals.user as User;
    requireRole(u.role, ["admin", "recruiter"]);
    const i = brief.parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      if (
        !(
          await tx.query(
            "SELECT id FROM records WHERE id=$1 AND kind='client'",
            [i.client_id],
          )
        ).rows.length
      )
        error("Client record not found");
      await validateOwner(tx, i.owner_id);
      await tx.query(
        "INSERT INTO search_mandates(id,client_id,title,search_type,business_objectives,success_criteria,competencies,compensation,confidentiality,owner_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [
          id,
          i.client_id,
          i.title,
          i.search_type,
          i.business_objectives,
          i.success_criteria,
          JSON.stringify(i.competencies),
          i.compensation,
          i.confidentiality,
          i.owner_id,
          i.status,
        ],
      );
      for (const member of new Set([u.id, i.owner_id]))
        await tx.query("INSERT INTO search_members VALUES($1,$2)", [
          id,
          member,
        ]);
      await event(
        tx,
        id,
        u,
        "mandate.created",
        id,
        "Search mandate created with an accountable owner and criterion-based brief.",
      );
    });
    res.status(201).json({ id });
  });
  app.get("/api/search/mandates/:id", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const m = await access(db, id, u, true);
    const [
      members,
      companies,
      milestones,
      applications,
      assessments,
      publications,
      feedback,
      events,
      tasks,
    ] = await Promise.all([
      db.query(
        "SELECT u.id,u.name,u.email,u.role FROM search_members mm JOIN users u ON u.id=mm.user_id WHERE mm.mandate_id=$1",
        [id],
      ),
      db.query(
        "SELECT * FROM search_companies WHERE mandate_id=$1 ORDER BY name",
        [id],
      ),
      db.query(
        "SELECT * FROM search_milestones WHERE mandate_id=$1 ORDER BY due_date NULLS LAST,title",
        [id],
      ),
      db.query(
        "SELECT a.*,p.name,p.headline,p.current_company,p.contact_permission FROM search_applications a JOIN search_people p ON p.id=a.person_id WHERE a.mandate_id=$1 ORDER BY a.created_at",
        [id],
      ),
      db.query(
        "SELECT s.*,u.name AS assessor_name FROM search_assessments s JOIN search_applications a ON a.id=s.application_id JOIN users u ON u.id=s.assessor_id WHERE a.mandate_id=$1 ORDER BY s.created_at DESC",
        [id],
      ),
      db.query(
        "SELECT * FROM search_publications WHERE mandate_id=$1 ORDER BY created_at DESC",
        [id],
      ),
      db.query(
        "SELECT f.*,u.name AS author_name FROM search_feedback f JOIN search_publications p ON p.id=f.publication_id JOIN users u ON u.id=f.author_id WHERE p.mandate_id=$1 ORDER BY f.created_at DESC",
        [id],
      ),
      db.query(
        "SELECT e.*,u.name AS actor_name FROM search_events e JOIN users u ON u.id=e.actor_id WHERE mandate_id=$1 ORDER BY e.id DESC LIMIT 200",
        [id],
      ),
      db.query(
        "SELECT id,title,status,result,created_at FROM tasks WHERE mandate_id=$1 ORDER BY created_at DESC",
        [id],
      ),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      mandate: m,
      members: members.rows,
      companies: companies.rows,
      milestones: milestones.rows,
      applications: applications.rows,
      assessments: assessments.rows,
      publications: publications.rows,
      feedback: feedback.rows,
      events: events.rows,
      tasks: tasks.rows,
    });
  });
  app.patch("/api/search/mandates/:id", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const { version, ...body } = req.body;
    z.number().int().positive().parse(version);
    const i = brief.parse(body);
    await db.transaction(async (tx) => {
      const old = await access(tx, id, u, true);
      await locked(tx, "search_mandates", id, version);
      if (i.client_id !== old.client_id)
        error("The client cannot be changed after mandate creation");
      if (
        i.owner_id !== old.owner_id &&
        u.role !== "admin" &&
        old.owner_id !== u.id
      )
        error("Only the owner or administrator can change ownership", 403);
      await validateOwner(tx, i.owner_id);
      if (
        JSON.stringify(i.competencies) !== JSON.stringify(old.competencies) &&
        (
          await tx.query(
            "SELECT s.id FROM search_assessments s JOIN search_applications a ON a.id=s.application_id WHERE a.mandate_id=$1 LIMIT 1",
            [id],
          )
        ).rows.length
      )
        error(
          "Assessment criteria are locked after the first assessment. Create a revised mandate for a changed rubric.",
          409,
        );
      await tx.query(
        "UPDATE search_mandates SET title=$2,search_type=$3,business_objectives=$4,success_criteria=$5,competencies=$6,compensation=$7,confidentiality=$8,owner_id=$9,status=$10,version=version+1,updated_at=now() WHERE id=$1",
        [
          id,
          i.title,
          i.search_type,
          i.business_objectives,
          i.success_criteria,
          JSON.stringify(i.competencies),
          i.compensation,
          i.confidentiality,
          i.owner_id,
          i.status,
        ],
      );
      await tx.query(
        "INSERT INTO search_members VALUES($1,$2) ON CONFLICT DO NOTHING",
        [id, i.owner_id],
      );
      await event(
        tx,
        id,
        u,
        "mandate.updated",
        id,
        "Search brief updated; existing assessment rubric preserved.",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/search/mandates/:id/members", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const i = z
      .object({ user_id: text(1, 100), action: z.enum(["grant", "revoke"]) })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const m = await access(tx, id, u, true);
      if (u.role !== "admin" && m.owner_id !== u.id)
        error("Only the mandate owner or administrator can manage access", 403);
      const target = (
        await tx.query(
          "SELECT * FROM users WHERE id=$1 AND password_hash<>'disabled'",
          [i.user_id],
        )
      ).rows[0];
      if (!target) error("Active account not found");
      if (i.action === "revoke" && i.user_id === m.owner_id)
        error("The owner must retain access");
      if (target.role === "client" && target.client_record_id !== m.client_id)
        error("Client account belongs to another client", 403);
      if (i.action === "grant")
        await tx.query(
          "INSERT INTO search_members VALUES($1,$2) ON CONFLICT DO NOTHING",
          [id, i.user_id],
        );
      else
        await tx.query(
          "DELETE FROM search_members WHERE mandate_id=$1 AND user_id=$2",
          [id, i.user_id],
        );
      await event(
        tx,
        id,
        u,
        "mandate.access_" + i.action,
        id,
        "Mandate access " + i.action + " recorded.",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/search/people/from-intake", async (req, res) => {
    const u = res.locals.user as User;
    requireRole(u.role, ["admin", "recruiter"]);
    const { candidate_id } = z
        .object({ candidate_id: text(1, 100) })
        .strict()
        .parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      const c = (
        await tx.query(
          "SELECT * FROM records WHERE id=$1 AND kind='candidate' AND data->>'synthetic' IS DISTINCT FROM 'true' FOR UPDATE",
          [candidate_id],
        )
      ).rows[0];
      if (!c) error("Intake candidate not found", 404);
      if (
        (
          await tx.query(
            "SELECT id FROM search_people WHERE intake_record_id=$1",
            [candidate_id],
          )
        ).rows.length
      )
        error("This intake candidate already has a reusable profile", 409);
      await tx.query(
        "INSERT INTO search_people(id,owner_id,name,email,phone,source_notes,intake_record_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          id,
          u.id,
          c.data.name,
          c.data.email || "",
          c.data.phone || "",
          "Imported from a private native recruitment application. Contact and client-sharing permissions for additional searches require separate recruiter verification.",
          candidate_id,
        ],
      );
      await audit(
        tx,
        u.id,
        "person.intake_linked",
        id,
        "Native applicant linked to reusable profile. Original resume remains private; content excluded from logs and AI.",
      );
    });
    res.status(201).json({ id });
  });
  app.post("/api/search/people", async (req, res) => {
    const u = res.locals.user as User;
    requireRole(u.role, ["admin", "recruiter"]);
    const i = personSchema.parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO search_people(id,owner_id,name,email,phone,current_company,headline,profile_url,source_url,source_notes,contact_permission,permission_notes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
        [
          id,
          u.id,
          i.name,
          i.email,
          i.phone,
          i.current_company,
          i.headline,
          i.profile_url,
          i.source_url,
          i.source_notes,
          i.contact_permission,
          i.permission_notes,
        ],
      );
      await audit(
        tx,
        u.id,
        "person.created",
        id,
        "Reusable candidate profile created. Personal details excluded from activity.",
      );
    });
    res.status(201).json({ id });
  });
  app.get("/api/search/people/:id", async (req, res) => {
    const p = await personAccess(db, String(req.params.id), res.locals.user);
    res.setHeader("Cache-Control", "no-store");
    res.json(p);
  });
  app.patch("/api/search/people/:id", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const { version, ...body } = req.body;
    z.number().int().positive().parse(version);
    await db.transaction(async (tx) => {
      const p = await personAccess(tx, id, u);
      if (u.role !== "admin" && p.owner_id !== u.id)
        error(
          "Only the profile owner or administrator can edit shared identity",
          403,
        );
      await locked(tx, "search_people", id, version);
      const nativeContacts =
        !!p.intake_record_id &&
        body.email === p.email &&
        body.phone === p.phone;
      const i = personSchema.parse(
        nativeContacts ? { ...body, email: "", phone: "" } : body,
      );
      if (nativeContacts) {
        i.email = p.email;
        i.phone = p.phone;
      }
      await tx.query(
        "UPDATE search_people SET name=$2,email=$3,phone=$4,current_company=$5,headline=$6,profile_url=$7,source_url=$8,source_notes=$9,contact_permission=$10,permission_notes=$11,version=version+1 WHERE id=$1",
        [
          id,
          i.name,
          i.email,
          i.phone,
          i.current_company,
          i.headline,
          i.profile_url,
          i.source_url,
          i.source_notes,
          i.contact_permission,
          i.permission_notes,
        ],
      );
      await audit(
        tx,
        u.id,
        "person.updated",
        id,
        "Candidate identity/contact permissions updated; personal details excluded.",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/search/mandates/:id/companies", async (req, res) => {
    const u = res.locals.user as User,
      m = String(req.params.id);
    const i = z
        .object({
          name: text(2, 200),
          disposition: z.enum(["target", "excluded"]),
          reason: text().default(""),
          source_url: url,
          evidence_notes: text().default(""),
        })
        .strict()
        .parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      await access(tx, m, u, true);
      if (i.disposition === "excluded" && i.reason.length < 10)
        error("Document the exclusion reason");
      if (
        (
          await tx.query(
            "SELECT id FROM search_companies WHERE mandate_id=$1 AND name_key=$2",
            [m, i.name.toLowerCase()],
          )
        ).rows.length
      )
        error("Company already recorded; edit the existing entry", 409);
      await tx.query(
        "INSERT INTO search_companies(id,mandate_id,name,name_key,disposition,reason,source_url,evidence_notes,retrieved_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [
          id,
          m,
          i.name,
          i.name.toLowerCase(),
          i.disposition,
          i.reason,
          i.source_url,
          i.evidence_notes,
          i.source_url ? new Date() : null,
        ],
      );
      await event(
        tx,
        m,
        u,
        "research.company_added",
        id,
        "Target or exclusion recorded with its source status.",
      );
    });
    res.status(201).json({ id });
  });
  app.patch("/api/search/companies/:id", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const i = z
      .object({
        version: z.number().int().positive(),
        disposition: z.enum(["target", "excluded"]),
        reason: text().default(""),
        research_status: z.enum(["not_started", "in_progress", "reviewed"]),
        source_url: url,
        evidence_notes: text().default(""),
      })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const c = await locked(tx, "search_companies", id, i.version, u);
      await access(tx, c.mandate_id, u, true);
      if (i.disposition === "excluded" && i.reason.length < 10)
        error("Document the exclusion reason");
      if (
        i.research_status === "reviewed" &&
        (!i.source_url || i.evidence_notes.length < 10)
      )
        error("Reviewed research requires source evidence and notes");
      await tx.query(
        "UPDATE search_companies SET disposition=$2,reason=$3,research_status=$4,source_url=$5,evidence_notes=$6,retrieved_at=$7,version=version+1 WHERE id=$1",
        [
          id,
          i.disposition,
          i.reason,
          i.research_status,
          i.source_url,
          i.evidence_notes,
          i.source_url ? new Date() : null,
        ],
      );
      await event(
        tx,
        c.mandate_id,
        u,
        "research.company_updated",
        id,
        "Research coverage/exclusion updated. No external contact performed.",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/search/mandates/:id/milestones", async (req, res) => {
    const u = res.locals.user as User,
      m = String(req.params.id);
    const i = z
        .object({
          title: text(3, 200),
          due_date: z.union([z.literal(""), z.iso.date()]).default(""),
        })
        .strict()
        .parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      await access(tx, m, u, true);
      await tx.query(
        "INSERT INTO search_milestones(id,mandate_id,title,due_date) VALUES($1,$2,$3,$4)",
        [id, m, i.title, i.due_date || null],
      );
      await event(
        tx,
        m,
        u,
        "milestone.created",
        id,
        "Mandate milestone created.",
      );
    });
    res.status(201).json({ id });
  });
  app.patch("/api/search/milestones/:id", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const i = z
      .object({
        version: z.number().int().positive(),
        status: z.enum(["planned", "in_progress", "completed"]),
        title: text(3, 200).optional(),
        due_date: z.union([z.literal(""), z.iso.date()]).optional(),
      })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const r = await locked(tx, "search_milestones", id, i.version, u);
      await access(tx, r.mandate_id, u, true);
      await tx.query(
        "UPDATE search_milestones SET status=$2,title=$3,due_date=$4,version=version+1 WHERE id=$1",
        [
          id,
          i.status,
          i.title || r.title,
          i.due_date === undefined ? r.due_date : i.due_date || null,
        ],
      );
      await event(
        tx,
        r.mandate_id,
        u,
        "milestone.updated",
        id,
        "Milestone status set to " + i.status + ".",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/search/mandates/:id/applications", async (req, res) => {
    const u = res.locals.user as User,
      m = String(req.params.id);
    const i = applicationSchema.parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      const mandate = await access(tx, m, u, true);
      if (["completed", "cancelled"].includes(mandate.status))
        error("Mandate is closed", 409);
      const p = await personAccess(tx, i.person_id, u);
      await excluded(tx, m, p.current_company);
      if (p.contact_permission === "do_not_contact")
        error("Candidate is marked do not contact", 409);
      if (
        (
          await tx.query(
            "SELECT id FROM search_applications WHERE mandate_id=$1 AND person_id=$2",
            [m, i.person_id],
          )
        ).rows.length
      )
        error("Person already participates in this mandate", 409);
      await tx.query(
        "INSERT INTO search_applications(id,mandate_id,person_id,evidence_summary,missing_information,share_consent,share_consent_notes) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          id,
          m,
          i.person_id,
          i.evidence_summary,
          i.missing_information,
          i.share_consent,
          i.share_consent_notes,
        ],
      );
      await event(
        tx,
        m,
        u,
        "pipeline.person_added",
        id,
        "Candidate linked to this mandate; other applications remain independent.",
      );
    });
    res.status(201).json({ id });
  });
  app.patch("/api/search/applications/:id", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const i = z
      .object({
        version: z.number().int().positive(),
        stage: z.enum(stages),
        evidence_summary: text().default(""),
        missing_information: text().default(""),
        decision_notes: text(10),
        share_consent: z.boolean(),
        share_consent_notes: text().default(""),
      })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const a = await locked(tx, "search_applications", id, i.version, u);
      const m = await access(tx, a.mandate_id, u, true);
      if (["completed", "cancelled"].includes(m.status))
        error("Mandate is closed", 409);
      const p = (
        await tx.query("SELECT * FROM search_people WHERE id=$1", [a.person_id])
      ).rows[0];
      if (i.stage !== a.stage && !transitions[a.stage].includes(i.stage))
        error("Invalid pipeline transition", 409);
      if (!["withdrawn", "not_progressing"].includes(i.stage)) {
        await excluded(tx, a.mandate_id, p.current_company);
        if (p.contact_permission === "do_not_contact")
          error("Candidate is marked do not contact", 409);
      }
      if (
        ["screening", "shortlist", "interview", "offer", "placed"].includes(
          i.stage,
        ) &&
        p.contact_permission !== "permitted"
      )
        error(
          "Document contact permission before progressing to screening",
          409,
        );
      if (i.share_consent && i.share_consent_notes.length < 10)
        error(
          "Record permission to share candidate information with this client",
        );
      if (
        ["shortlist", "interview", "offer", "placed"].includes(i.stage) &&
        !(
          await tx.query(
            "SELECT id FROM search_assessments WHERE application_id=$1 AND kind='interview' LIMIT 1",
            [id],
          )
        ).rows.length
      )
        error(
          "A documented interview assessment is required before shortlisting",
          409,
        );
      await tx.query(
        "UPDATE search_applications SET stage=$2,evidence_summary=$3,missing_information=$4,decision_notes=$5,share_consent=$6,share_consent_notes=$7,version=version+1 WHERE id=$1",
        [
          id,
          i.stage,
          i.evidence_summary,
          i.missing_information,
          i.decision_notes,
          i.share_consent,
          i.share_consent_notes,
        ],
      );
      await event(
        tx,
        a.mandate_id,
        u,
        "pipeline.recruiter_decision",
        id,
        "Recruiter recorded " +
          a.stage +
          " → " +
          i.stage +
          ". Decision notes retained in the restricted application.",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/search/applications/:id/assessments", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const i = z
        .object({
          kind: z.enum(["interview", "reference"]),
          criterion_results: z
            .array(
              z
                .object({
                  criterion_id: text(1, 80),
                  rating: z.number().int().min(1).max(5).nullable(),
                  evidence: text().default(""),
                  missing_information: text().default(""),
                })
                .strict(),
            )
            .min(1)
            .max(20),
          feedback: text(10),
          reference_consent_notes: text().default(""),
        })
        .strict()
        .parse(req.body),
      assessmentId = randomUUID();
    await db.transaction(async (tx) => {
      const a = (
        await tx.query(
          "SELECT * FROM search_applications WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!a) error("Application not found", 404);
      const m = await access(tx, a.mandate_id, u, true);
      if (["completed", "cancelled"].includes(m.status))
        error("Mandate is closed", 409);
      const p = (
        await tx.query(
          "SELECT contact_permission FROM search_people WHERE id=$1",
          [a.person_id],
        )
      ).rows[0];
      if (p.contact_permission !== "permitted")
        error(
          "Candidate contact permission is required before assessment",
          409,
        );
      if (i.kind === "reference" && i.reference_consent_notes.length < 10)
        error("Reference checks require recorded candidate consent");
      const expected = new Set(m.competencies.map((c: any) => c.id));
      if (
        i.criterion_results.length !== expected.size ||
        new Set(i.criterion_results.map((c) => c.criterion_id)).size !==
          expected.size ||
        i.criterion_results.some((c) => !expected.has(c.criterion_id))
      )
        error("Assess every mandate criterion exactly once");
      if (
        i.criterion_results.some(
          (c) => c.rating !== null && c.evidence.length < 10,
        )
      )
        error("Every rating requires criterion-specific supporting evidence");
      if (
        i.criterion_results.some(
          (c) => c.rating === null && c.missing_information.length < 10,
        )
      )
        error("Unrated criteria require missing-information notes");
      await tx.query(
        "INSERT INTO search_assessments(id,application_id,assessor_id,kind,criterion_results,feedback,reference_consent_notes) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          assessmentId,
          id,
          u.id,
          i.kind,
          JSON.stringify(i.criterion_results),
          i.feedback,
          i.reference_consent_notes,
        ],
      );
      await event(
        tx,
        a.mandate_id,
        u,
        "assessment.recorded",
        assessmentId,
        "Human " +
          i.kind +
          " scorecard saved with criterion evidence. Assessment history is append-only.",
      );
    });
    res.status(201).json({ id: assessmentId });
  });
  app.get("/api/search/mandates/:id/comparison", async (req, res) => {
    const u = res.locals.user as User,
      m = await access(db, String(req.params.id), u, true);
    const applications = (
      await db.query(
        "SELECT a.id,a.stage,p.name FROM search_applications a JOIN search_people p ON p.id=a.person_id WHERE a.mandate_id=$1 ORDER BY p.name",
        [m.id],
      )
    ).rows;
    const assessments = (
      await db.query(
        "SELECT s.*,u.name AS assessor_name FROM search_assessments s JOIN search_applications a ON a.id=s.application_id JOIN users u ON u.id=s.assessor_id WHERE a.mandate_id=$1 AND s.kind='interview' ORDER BY s.created_at DESC",
        [m.id],
      )
    ).rows;
    const rows = applications.flatMap((a) => {
      const latest = assessments.find((s) => s.application_id === a.id);
      return m.competencies.map((c: any) => {
        const r = latest?.criterion_results.find(
          (r: any) => r.criterion_id === c.id,
        );
        return {
          Candidate: a.name,
          Stage: a.stage,
          Criterion: c.title,
          Weight: c.weight,
          Rating: r?.rating ?? "Unrated",
          Evidence: r?.evidence || "",
          Missing:
            r?.missing_information || (!latest ? "Assessment missing" : ""),
          Assessor: latest?.assessor_name || "",
          AssessedAt: latest?.created_at || "",
        };
      });
    });
    res.setHeader("Cache-Control", "no-store");
    await event(
      db,
      m.id,
      u,
      "assessment.comparison_exported",
      m.id,
      "Criterion-based comparison exported. No automated ranking or selection.",
    );
    if (req.query.format === "csv") {
      res.type("text/csv");
      res.attachment("mandate-comparison.csv");
      res.send(
        csv(
          [
            "Candidate",
            "Stage",
            "Criterion",
            "Weight",
            "Rating",
            "Evidence",
            "Missing",
            "Assessor",
            "AssessedAt",
          ],
          rows,
        ),
      );
    } else
      res.json({ mandateId: m.id, rows, decision: "Human review required" });
  });
  app.post("/api/search/mandates/:id/publications", async (req, res) => {
    const u = res.locals.user as User,
      m = String(req.params.id);
    const i = z
        .object({
          kind: z.enum(["shortlist", "progress"]),
          application_id: text(0, 100).default(""),
          summary: text(20, 6000),
        })
        .strict()
        .parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      const mandate = await access(tx, m, u, true);
      let snapshot: any = { title: mandate.title, summary: i.summary };
      if (
        !(
          await tx.query(
            "SELECT u.id FROM search_members mm JOIN users u ON u.id=mm.user_id WHERE mm.mandate_id=$1 AND u.role='client' AND u.password_hash<>'disabled'",
            [m],
          )
        ).rows.length
      )
        error("Assign at least one client reviewer before publishing");
      if (i.kind === "shortlist") {
        const a = (
          await tx.query(
            "SELECT a.*,p.name,p.headline,p.contact_permission,p.current_company FROM search_applications a JOIN search_people p ON p.id=a.person_id WHERE a.id=$1 AND a.mandate_id=$2 FOR UPDATE OF a,p",
            [i.application_id, m],
          )
        ).rows[0];
        if (
          !a ||
          !["shortlist", "interview", "offer", "placed"].includes(a.stage)
        )
          error(
            "Only shortlisted or later-stage candidates may be presented",
            409,
          );
        if (!a.share_consent || a.share_consent_notes.length < 10)
          error(
            "Candidate permission to share with this client is required",
            409,
          );
        if (a.contact_permission === "do_not_contact")
          error("Candidate is marked do not contact", 409);
        await excluded(tx, m, a.current_company);
        // Only recruiter-authored client summary and identity headline are published; no contact data, private scorecards or source notes.
        snapshot = {
          ...snapshot,
          candidate: { name: a.name, headline: a.headline },
          stage: a.stage,
        };
      } else {
        if (i.application_id)
          error("Progress reports cannot reference an application");
        const milestones = (
          await tx.query(
            "SELECT title,due_date,status FROM search_milestones WHERE mandate_id=$1 ORDER BY due_date NULLS LAST",
            [m],
          )
        ).rows;
        snapshot = { ...snapshot, milestones };
      }
      await tx.query(
        "INSERT INTO search_publications(id,mandate_id,application_id,kind,snapshot,created_by) VALUES($1,$2,$3,$4,$5,$6)",
        [
          id,
          m,
          i.application_id || null,
          i.kind,
          JSON.stringify(snapshot),
          u.id,
        ],
      );
      await event(
        tx,
        m,
        u,
        "client.publication",
        id,
        "Recruiter published a reviewed " + i.kind + " snapshot.",
        true,
      );
    });
    res.status(201).json({ id });
  });
  app.get("/api/search/portal/:id", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const m = await access(db, id, u);
    const publications = (
      await db.query(
        `SELECT p.id,p.kind,p.snapshot,p.created_at FROM search_publications p WHERE p.mandate_id=$1 AND (p.kind='progress' OR EXISTS(SELECT 1 FROM search_applications a JOIN search_people person ON person.id=a.person_id WHERE a.id=p.application_id AND a.share_consent=true AND person.contact_permission<>'do_not_contact' AND a.stage NOT IN ('withdrawn','not_progressing') AND NOT EXISTS(SELECT 1 FROM search_companies c WHERE c.mandate_id=a.mandate_id AND c.disposition='excluded' AND c.name_key=lower(trim(person.current_company))))) ORDER BY p.created_at DESC`,
        [id],
      )
    ).rows;
    const feedback = (
      await db.query(
        "SELECT f.id,f.publication_id,f.recommendation,f.notes,f.created_at,u.name AS author_name FROM search_feedback f JOIN search_publications p ON p.id=f.publication_id JOIN users u ON u.id=f.author_id WHERE p.mandate_id=$1 ORDER BY f.created_at DESC",
        [id],
      )
    ).rows;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      mandate: {
        id,
        title: m.title,
        status: m.status,
        search_type: m.search_type,
      },
      publications,
      feedback: feedback.filter((f) =>
        publications.some((p) => p.id === f.publication_id),
      ),
    });
  });
  app.post("/api/search/publications/:id/feedback", async (req, res) => {
    const u = res.locals.user as User,
      id = String(req.params.id);
    const i = z
        .object({
          recommendation: z.enum([
            "interested",
            "interview_requested",
            "needs_information",
            "not_progressing",
            "acknowledged",
          ]),
          notes: text(10),
        })
        .strict()
        .parse(req.body),
      feedbackId = randomUUID();
    await db.transaction(async (tx) => {
      const p = (
        await tx.query("SELECT * FROM search_publications WHERE id=$1", [id])
      ).rows[0];
      if (!p) error("Publication not found", 404);
      await access(tx, p.mandate_id, u);
      if (p.kind === "shortlist") {
        const active = (
          await tx.query(
            "SELECT a.id FROM search_applications a JOIN search_people person ON person.id=a.person_id WHERE a.id=$1 AND a.share_consent=true AND person.contact_permission<>'do_not_contact' AND a.stage NOT IN ('withdrawn','not_progressing') AND NOT EXISTS(SELECT 1 FROM search_companies c WHERE c.mandate_id=a.mandate_id AND c.disposition='excluded' AND c.name_key=lower(trim(person.current_company)))",
            [p.application_id],
          )
        ).rows.length;
        if (!active)
          error("This candidate presentation is no longer available", 409);
      }
      await tx.query(
        "INSERT INTO search_feedback(id,publication_id,author_id,recommendation,notes) VALUES($1,$2,$3,$4,$5)",
        [feedbackId, id, u.id, i.recommendation, i.notes],
      );
      await event(
        tx,
        p.mandate_id,
        u,
        "client.feedback",
        feedbackId,
        "Review feedback recorded. Candidate stage and final selection remain recruiter controlled.",
        true,
      );
    });
    res.status(201).json({ id: feedbackId });
  });
  app.post("/api/search/mandates/:id/tasks", async (req, res) => {
    const u = res.locals.user as User,
      m = String(req.params.id);
    const { title } = z
        .object({ title: text(5, 500) })
        .strict()
        .parse(req.body),
      id = randomUUID();
    await db.transaction(async (tx) => {
      const mandate = await access(tx, m, u, true);
      if (["completed", "cancelled"].includes(mandate.status))
        error("Mandate is closed", 409);
      await tx.query(
        "INSERT INTO tasks(id,title,status,agent_id,created_by,mandate_id,result) VALUES($1,$2,'queued','coordinator',$3,$4,$5)",
        [id, title, u.id, m, JSON.stringify({ context: { mandateId: m } })],
      );
      await event(
        tx,
        m,
        u,
        "mandate.task_created",
        id,
        "Bounded internal research/pipeline review queued. No external action requested.",
      );
    });
    res.status(201).json({ id });
  });
}
