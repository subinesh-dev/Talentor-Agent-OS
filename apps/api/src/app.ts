import {outreachRewriteRoutes} from "./content-synthesis-routes.js";
import { criteriaRevisionRequest, matchCriteria } from "./match-criteria.js";
import { buildMatchEvidenceGraph } from "./match-evidence-graph.js";
import { buildJobDiscoveryGraph } from "./job-discovery-graph.js";
import { buildCandidateIntakeGraph } from "./candidate-intake-graph.js";
import {requestRateKey} from "./rate-key.js";
import { discoveryRoutes, discoveryTick } from "./discovery.js";
import { scanJobDrive } from "./job-drive.js";
import express from "express";
import { discoveryChatRoutes } from "./discovery-chat.js";
import { automaticMatchOutput, ensureHostedJobOutputs, ensureRankStageStorage, matchConfirmedJob, readRankJobStatuses, readRankMatch, requestAgentScorecard, setRankJobEnabled } from "./hosted-job-outputs.js";
import { devMatchReasoningEnabled } from "./match-evidence-reasoning.js";
import { activeHostedDriveFolder } from "./hosted-drive-scope.js";
import { checkSeekPlayground } from "./seek-playground.js";
import { startConfirmedJobMatch } from "./confirmed-match-trigger.js";
import { confirmedMatchJob, currentScorecard, draftJobScorecard, editJobScorecard, listScorecards, scorecardEdit } from "./job-match-scorecard.js";
import { candidateSourcingRoutes, initializeHostedCandidateSourcing } from "./candidate-sourcing.js";
import { recruiterWorkspaceRoutes } from "./recruiter-workspace.js";
import { jobShortlistRoutes } from "./job-shortlist.js";
import { discoveryCapabilities } from "./discovery-planner.js";
import { importPublicBoard } from "./sources.js";
import { searchRoutes, access as mandateAccess } from "./search.js";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { auth, tokenHash, verifyPassword, requireRole, workspaceSignInRequired } from "./auth.js";
import { agentOfficeActivityRoutes } from "./agent-office-activity.js";
import { pitchMailRoutes, pitchRecordLookup } from "./pitch-mail.js";
import { whatsappRoutes } from "./whatsapp-client.js";
import { audit, type Database } from "./db.js";
import { agentServerEnabled, config, persistentBackendEnabled } from "./config.js";
import { validBackendProxyToken } from "./backend-proxy-auth.js";
import { jobSheetMirrorStatus } from "./sheets-job-mirror.js";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { hashPassword } from "./auth.js";
import {
  readWorkbook,
  saveRecords,
  schema,
  spreadsheetId,
  csv,
} from "./sheets.js";
import { createTask, approve, assertTransition } from "./workflow.js";
import { resumeStorage, validateUpload } from "./storage.js";
import { manualOutreach } from "./manual-outreach.js";
import {
  greenhouse,
  importJob,
  matchEvidence,
  contactSchema,
  createRecruitmentDraft,
  previewRecruitmentPost,
} from "./recruitment.js";
import type { MatchJob } from "./resume-index.js";

export type ResumeIndexController = {
  status: () => object | Promise<object>;
  matchJob?: (
    job: MatchJob,
    topK?: number,
  ) => Promise<any[]>;
  triggerScan?: (batchLimit?: number) => Promise<object>;
  listCandidates?: (query: string, offset: number, limit: number) => Promise<object> | null;
  listResumeFiles?: (query: string, offset: number, limit: number) => Promise<object>;
  openResume?: (id: string) => Promise<{ bytes: Buffer; pdf: boolean } | null>;
};

const resumePageQuery = z.object({
  q: z.string().trim().max(200).default(""),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export function createApp(
  db: Database,
  resumeIndex?: (() => object) | ResumeIndexController,
) {
  const resumeIndexStatus =
    typeof resumeIndex === "function"
      ? resumeIndex
      : resumeIndex?.status
        ? () => resumeIndex.status()
        : undefined;

  function candidateYearsForWorkspace(data: Record<string, unknown>) {
    if (typeof data.yearsExperience === "number") return data.yearsExperience;
    if (!agentServerEnabled() || process.env.TALENTOR_IMMEDIATE_MATCH_DEV !== "true" ||
        typeof data.experience !== "string") return undefined;
    const profile = data.experience.match(/(?:^|\n)\s*(?:professional summary|career summary|summary|professional profile|profile)\s*[:\n]([^\n]*(?:\n[^\n]+)?)/i)?.[1];
    const duration = profile?.match(/\b(\d{1,2})\s*\+?\s*years? of (?:professional |work |relevant )?experience\b/i);
    return duration ? Number(duration[1]) : undefined;
  }

  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use("/api", (req, res, next) => {
    if (!persistentBackendEnabled()) return next();
    const expected = process.env.TALENTOR_BACKEND_PROXY_TOKEN?.trim();
    if (!expected || Buffer.byteLength(expected) < 32)
      return res.status(503).json({ error: "Backend proxy authentication is not configured." });
    if (!validBackendProxyToken(expected, req.header("x-talentor-backend-token") ?? ""))
      return res.status(401).json({ error: "Unauthorized" });
    next();
  });
  app.use(express.json({ limit: "2mb" }));
  app.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.headers.origin;
      if (
        origin &&
        ![
          "http://127.0.0.1:5173",
          "http://localhost:5173",
          `http://127.0.0.1:${config.port}`,
          `http://localhost:${config.port}`,
          ...(process.env.APP_ORIGIN ? [process.env.APP_ORIGIN] : []),
          ...(agentServerEnabled() && process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true" && process.env.TALENTOR_DEV_WEB_ORIGIN
            ? [process.env.TALENTOR_DEV_WEB_ORIGIN] : []),
        ].includes(origin)
      )
        return res.status(403).json({ error: "Origin not permitted" });
      if (req.headers["sec-fetch-site"] === "cross-site")
        return res.status(403).json({ error: "Cross-site request denied" });
    }
    next();
  });
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/cron/discovery", async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (agentServerEnabled()) return res.sendStatus(404);
    if (
      secret &&
      req.query.key !== secret &&
      req.headers.authorization !== `Bearer ${secret}`
    ) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    let scanned = false;
    try {
      const driveScan = await scanJobDrive(db);
      scanned = !!(await discoveryTick(db)) || driveScan.imported > 0;
    } catch (e: any) {
      console.error("Cron discovery error:", e?.message);
    }
    res.json({ ok: true, scanned });
  });
  app.get("/api/setup", async (_req, res) =>
    res.json({
      tokenLocation:
        process.env.VERCEL === "1" || agentServerEnabled() || persistentBackendEnabled() ? "backend_environment" : "local_file",
      required: !(
        await db.query(
          "SELECT id FROM users WHERE password_hash <> 'disabled' LIMIT 1",
        )
      ).rows.length,
    }),
  );
  app.post(
    "/api/setup",
    rateLimit({ keyGenerator: requestRateKey, windowMs: 15 * 60 * 1000, limit: 10 }),
    async (req, res) => {
      const i = z
        .object({
          token: z.string().min(20).max(100),
          name: z.string().min(2).max(160),
          email: z.email(),
          password: z.string().min(14).max(200),
        })
        .parse(req.body);
      let expected = (
        process.env.VERCEL === "1" || agentServerEnabled() || persistentBackendEnabled() ? process.env.SETUP_TOKEN || "" : ""
      ).trim();
      try {
        if (process.env.VERCEL !== "1" && !agentServerEnabled() && !persistentBackendEnabled())
          expected = (
            await readFile(path.join(config.dataDir, "setup-token.txt"), "utf8")
          ).trim();
      } catch {}
      if (!expected || tokenHash(i.token.trim()) !== tokenHash(expected))
        return res.status(403).json({ error: "Setup token is invalid" });
      await db.transaction(async (tx) => {
        if (db.mode === "postgres")
          await tx.query("SELECT pg_advisory_xact_lock(724022)");
        if (
          (
            await tx.query(
              "SELECT id FROM users WHERE password_hash <> 'disabled' LIMIT 1",
            )
          ).rows.length
        )
          throw Object.assign(new Error("Workspace already configured"), {
            status: 409,
          });
        const id = randomUUID();
        await tx.query(
          "INSERT INTO users(id,name,email,password_hash,role) VALUES($1,$2,$3,$4,'admin')",
          [id, i.name, i.email.toLowerCase(), hashPassword(i.password)],
        );
        await audit(
          tx,
          id,
          "workspace.configured",
          "workspace",
          "Administrator created; development accounts disabled.",
        );
      });
      await unlink(path.join(config.dataDir, "setup-token.txt")).catch(
        () => {},
      );
      res.status(201).json({ ok: true });
    },
  );
  app.post(
    "/api/login",
    rateLimit({ keyGenerator: requestRateKey, windowMs: 15 * 60 * 1000, limit: 20 }),
    async (req, res) => {
      const input = z
        .object({ email: z.email(), password: z.string().min(1).max(200) })
        .parse(req.body);
      const u = (
        await db.query("SELECT * FROM users WHERE email=$1", [
          input.email.toLowerCase(),
        ])
      ).rows[0];
      if (
        !u ||
        u.password_hash === "disabled" ||
        !verifyPassword(input.password, u.password_hash)
      )
        return res
          .status(401)
          .json({ error: "Email or password is incorrect" });
      const token = randomBytes(32).toString("hex");
      await db.transaction(async (tx) => {
        await tx.query(
          "INSERT INTO sessions VALUES($1,$2,now()+interval '12 hours')",
          [tokenHash(token), u.id],
        );
        await audit(tx, u.id, "session.login", u.id, "Local sign-in");
      });
      res.cookie("talentor_session", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: process.env.COOKIE_SECURE === "true" || agentServerEnabled() || persistentBackendEnabled(),
        maxAge: 12 * 60 * 60 * 1000,
        path: "/",
      });
      res.json({ id: u.id, name: u.name, role: u.role });
    },
  );
  // Each open visitor receives a distinct audit identity and an expiring session.
  app.post("/api/guest-session", rateLimit({ keyGenerator: requestRateKey,windowMs:15*60*1000,limit:40}), async (req,res)=>{
    if (workspaceSignInRequired()) return res.status(401).json({ error: "Please sign in" });
    const existing=req.headers.cookie?.split(";").map(x=>x.trim()).find(x=>x.startsWith("talentor_session="))?.slice("talentor_session=".length);
    if(existing){
      const current=(await db.query("SELECT u.id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()",[tokenHash(existing)])).rows[0];
      if(current)return res.json(current);
    }
    const id="guest-"+randomUUID(), token=randomBytes(32).toString("hex");
    await db.transaction(async tx=>{
      await tx.query("INSERT INTO users(id,name,email,password_hash,role) VALUES($1,$2,$3,'disabled','recruiter')",[id,"Visitor",id+"@visitors.invalid"]);
      await tx.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '30 days')",[tokenHash(token),id]);
      await audit(tx,id,"visitor.opened","workspace","Passwordless visitor session created");
    });
    res.cookie("talentor_session",token,{httpOnly:true,sameSite:"strict",secure:process.env.COOKIE_SECURE==="true"||process.env.VERCEL==="1"||persistentBackendEnabled(),maxAge:30*24*60*60*1000,path:"/"});
    res.status(201).json({id,name:"Visitor",role:"recruiter"});
  });
  // Primary intake is public only for confirmed jobs with a service agreement. PII is never relabelled synthetic.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 6 },
  });
  app.get("/api/public/jobs/:id", async (req, res) => {
    const j = (
      await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [
        req.params.id,
      ])
    ).rows[0]?.data;
    if (!j || !j.vacancyConfirmed || !j.serviceAgreed)
      return res
        .status(404)
        .json({ error: "Applications are not open for this vacancy" });
    res.json({
      title: j.title,
      company: j.company,
      location: j.location,
      requirements: j.requirements,
      synthetic: j.synthetic,
    });
  });
  app.post(
    "/api/public/jobs/:id/apply",
    rateLimit({ keyGenerator: requestRateKey, windowMs: 60 * 60 * 1000, limit: 10 }),
    upload.single("resume"),
    async (req, res) => {
      const input = z
        .object({
          name: z.string().min(2).max(160),
          email: z.email(),
          phone: z.string().trim().max(40).optional(),
          consent: z.literal("true"),
        })
        .parse(req.body);
      const j = (
        await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [
          req.params.id,
        ])
      ).rows[0]?.data;
      if (!j || !j.vacancyConfirmed || !j.serviceAgreed)
        return res.status(404).json({ error: "Applications are not open" });
      if (!req.file) return res.status(400).json({ error: "Resume required" });
      const type = validateUpload(req.file);
      const resumeId = randomUUID(),
        candidateId = randomUUID();
      await resumeStorage(db).put(resumeId, req.file.buffer);
      const experience =
        type === "txt" ? req.file.buffer.toString("utf8").slice(0, 30000) : "";
      await db.transaction(async (tx) => {
        await tx.query("INSERT INTO records(id,kind,data) VALUES($1,$2,$3)", [
          resumeId,
          "resume",
          JSON.stringify({
            candidateId,
            filename: req.file!.originalname.split(/[\\/]/).pop()?.slice(0, 255),
            type,
            size: req.file!.size,
            classification: "confidential",
            extractionStatus:
              type === "txt"
                ? "Text available locally"
                : "PDF extraction requires implementation",
          }),
        ]);
        await tx.query("INSERT INTO records(id,kind,data) VALUES($1,$2,$3)", [
          candidateId,
          "candidate",
          JSON.stringify({
            ...input,
            jobId: req.params.id,
            resumeId,
            experience,
            synthetic: false,
            classification: "confidential",
            status: "Needs recruiter review",
          }),
        ]);
        await audit(
          tx,
          "applicant",
          "application.received",
          candidateId,
          "Consented application and private resume received; content excluded from activity logs and Gemini.",
        );
      });
      res
        .status(201)
        .json({ message: "Application received", reference: candidateId });
    },
  );
  app.use("/api", auth(db));
  if (agentServerEnabled() && process.env.TALENTOR_SEEK_DEV_ENABLED === "true") {
    app.get("/api/integrations/seek/playground",
      rateLimit({ keyGenerator: requestRateKey, windowMs: 60_000, limit: 6 }),
      async (_req, res) => {
        requireRole(res.locals.user.role, ["admin", "recruiter"]);
        res.setHeader("Cache-Control", "no-store");
        res.json(await checkSeekPlayground());
      },
    );
  }
  app.get("/api/resume-index", async (_req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    res.json(await resumeIndexStatus?.() ?? { state: "Off" });
  });
  app.get("/api/resume-index/candidates", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const index = typeof resumeIndex === "object" ? resumeIndex : undefined;
    if (!index?.listCandidates) return res.sendStatus(404);
    const { q, offset, limit } = resumePageQuery.parse(req.query);
    res.setHeader("Cache-Control", "no-store");
    const page = index.listCandidates(q, offset, limit);
    if (!page) return res.status(503).json({ error: "The resume index is starting. Try again shortly." });
    res.json(await page);
  });
  app.get("/api/resume-index/files", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const index = typeof resumeIndex === "object" ? resumeIndex : undefined;
    if (!index?.listResumeFiles) return res.sendStatus(404);
    const { q, offset, limit } = resumePageQuery.parse(req.query);
    res.setHeader("Cache-Control", "no-store");
    res.json(await index.listResumeFiles(q, offset, limit));
  });
  app.get("/api/resume-index/resumes/:id", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const index = typeof resumeIndex === "object" ? resumeIndex : undefined;
    if (!index?.openResume || !/^[a-f0-9]{64}$/.test(req.params.id)) return res.sendStatus(404);
    const resume = await index.openResume(req.params.id);
    if (!resume) return res.status(404).json({ error: "Resume file not found." });
    res.set({
      "Cache-Control": "no-store",
      "Content-Type": resume.pdf ? "application/pdf" : "text/plain; charset=utf-8",
      "Content-Disposition": resume.pdf ? 'inline; filename="resume.pdf"' : 'inline; filename="resume.txt"',
    }).send(resume.bytes);
  });
  app.post("/api/resume-index/scan", async (_req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    if (typeof resumeIndex === "object" && resumeIndex?.triggerScan) {
      const result = await resumeIndex.triggerScan();
      return res.json(result);
    }
    res.json({ message: "Scan triggered or resume index not active" });
  });
  app.get("/api/me", (_req, res) => res.json(res.locals.user));
  app.post("/api/logout", async (req, res) => {
    const token = req.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("talentor_session="))
      ?.slice(17);
    if (token)
      await db.query("DELETE FROM sessions WHERE token_hash=$1", [
        tokenHash(token),
      ]);
    res.clearCookie("talentor_session", { path: "/" });
    res.json({ ok: true });
  });
  searchRoutes(app, db);
  // Client sessions cannot reach legacy workspace, candidate/resume, agents, tasks or export APIs.
  app.use("/api", (_req, res, next) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    next();
  });
  discoveryChatRoutes(app, db);
  outreachRewriteRoutes(app,db);
  agentOfficeActivityRoutes(app);
  pitchMailRoutes(app, pitchRecordLookup(db));
  whatsappRoutes(app);
  discoveryRoutes(app, db);
  app.use("/api/tasks/:id", async (req, res, next) => {
    const t = (
      await db.query("SELECT mandate_id FROM tasks WHERE id=$1", [
        req.params.id,
      ])
    ).rows[0];
    if (t?.mandate_id)
      await mandateAccess(db, t.mandate_id, res.locals.user, true);
    next();
  });
  app.use("/api/approvals/:id", async (req, res, next) => {
    const t = (
      await db.query(
        "SELECT t.mandate_id FROM approvals a JOIN tasks t ON t.id=a.task_id WHERE a.id=$1",
        [req.params.id],
      )
    ).rows[0];
    if (t?.mandate_id)
      await mandateAccess(db, t.mandate_id, res.locals.user, true);
    next();
  });
  app.get("/api/workspace", async (_req, res) => {
    const driveFolder = activeHostedDriveFolder();
    const [records, agents, tasks, approvals, activity, usage] =
      await Promise.all(
        ["records", "agents", "tasks", "approvals", "activity", "usage"].map(
          (table) => table === "records" && driveFolder
            ? db.query(
              "SELECT r.* FROM records r WHERE NOT EXISTS (" +
              "SELECT 1 FROM hosted_drive_import d JOIN records rr ON rr.id=d.resume_id " +
              "WHERE (r.id=d.resume_id OR r.id=d.candidate_id) AND rr.data->>'sourceDriveFolderId' IS DISTINCT FROM $1)",
              [driveFolder],
            )
            : db.query(
              `SELECT * FROM ${table} ${table === "records" ? "WHERE kind IN ('job','placement','client') LIMIT 300" : table === "activity" ? "ORDER BY id DESC LIMIT 100" : table === "usage" ? "ORDER BY created_at DESC LIMIT 1000" : ""}`,
            ),
        ),
      );
    const retired = new Set(
      (await db.query("SELECT id FROM retired_demo_entities")).rows.map(
        (r) => r.id,
      ),
    );
    const versions = (await db.query("SELECT id,version FROM record_versions"))
      .rows;
    // Profile enrichment is intentionally deferred to candidate detail views.
    // Scanning sourcing results here made the initial workspace request take
    // tens of seconds on larger workspaces and left the app on its loading screen.
    const sourcingProfiles = new Map<string, Record<string, unknown>>();
    for (const record of records.rows) {
      if (record.kind === "candidate" && record.data?.source === "linkedin") {
        const key = String(record.data?.sourceId || record.id || "");
        const sourced = sourcingProfiles.get(key);
        if (sourced) {
          record.data = {
            ...record.data,
            ...(!record.data.headline && sourced.headline ? { headline: sourced.headline } : {}),
            ...(!record.data.location && sourced.location ? { location: sourced.location } : {}),
            ...(!record.data.city && sourced.city ? { city: sourced.city } : {}),
            ...(!record.data.state && sourced.state ? { state: sourced.state } : {}),
            ...(!record.data.country && sourced.country ? { country: sourced.country } : {}),
            ...(!record.data.photoUrl && sourced.photoUrl ? { photoUrl: sourced.photoUrl } : {}),
            ...(!record.data.coverPhotoUrl && sourced.coverPhotoUrl ? { coverPhotoUrl: sourced.coverPhotoUrl } : {}),
            ...(!record.data.about && sourced.about ? { about: sourced.about } : {}),
            ...(!record.data.profileSections && sourced.profileSections ? { profileSections: sourced.profileSections } : {}),
            ...(!record.data.languages?.length && Array.isArray(sourced.languages) && sourced.languages.length ? { languages: sourced.languages } : {}),
            ...(!record.data.evidence && Array.isArray(sourced.evidence) && sourced.evidence.length ? { evidence: sourced.evidence } : {}),
          };
        }
      }
    }
    const user = res.locals.user;
    const visibleMandates = new Set(
      (
        await db.query(
          "SELECT id FROM search_mandates m WHERE $1='admin' OR EXISTS(SELECT 1 FROM search_members mm WHERE mm.mandate_id=m.id AND mm.user_id=$2)",
          [user.role, user.id],
        )
      ).rows.map((m) => m.id),
    );
    const allMandates = new Set(
      (await db.query("SELECT id FROM search_mandates")).rows.map((m) => m.id),
    );
    const visibleTasks = tasks.rows.filter(
      (t) => !t.mandate_id || visibleMandates.has(t.mandate_id),
    );
    const hiddenTasks = new Set(
      tasks.rows
        .filter((t) => t.mandate_id && !visibleMandates.has(t.mandate_id))
        .map((t) => t.id),
    );
    const hiddenApprovals = new Set(
      approvals.rows.filter((a) => hiddenTasks.has(a.task_id)).map((a) => a.id),
    );
    const allPeople = new Set(
      (await db.query("SELECT id FROM search_people")).rows.map((p) => p.id),
    );
    const visiblePeople = new Set(
      (
        await db.query(
          "SELECT p.id FROM search_people p WHERE $1='admin' OR p.owner_id=$2 OR EXISTS(SELECT 1 FROM search_applications a JOIN search_members mm ON mm.mandate_id=a.mandate_id WHERE a.person_id=p.id AND mm.user_id=$2)",
          [user.role, user.id],
        )
      ).rows.map((p) => p.id),
    );
    const safeRecords = records.rows.filter(r => !r.data?.retiredDiscoveryProvider && !r.data?.removedByRecruiter)
      .map((r) => ({
        ...r,
        version: versions.find((v) => v.id === r.id)?.version || 1,
      }))
      .map((r) =>
        r.kind === "candidate"
          ? { ...r, data: { ...r.data, yearsExperience: candidateYearsForWorkspace(r.data), experience: undefined } }
          : r,
      );
    res.json({
      records: safeRecords,
      agents: agents.rows,
      tasks: visibleTasks,
      approvals: approvals.rows.filter((a) => !hiddenTasks.has(a.task_id)),
      activity: activity.rows.filter(
        (a) =>
          !["workspace.seeded"].includes(a.action) &&
          !retired.has(a.entity_id) &&
          (!allMandates.has(a.entity_id) || visibleMandates.has(a.entity_id)) &&
          !hiddenTasks.has(a.entity_id) &&
          !hiddenApprovals.has(a.entity_id) &&
          (!allPeople.has(a.entity_id) || visiblePeople.has(a.entity_id)),
      ),
      usage: usage.rows.filter((u) => !hiddenTasks.has(u.task_id)),
      connections: {
        resumeLibraryAvailable: typeof resumeIndex === "object" && !!resumeIndex.listCandidates,
        automaticMatchingAvailable: true,
        agentMatchAvailable: true,
        resumeVectorMatchAvailable: typeof resumeIndex === "object" && !!resumeIndex.matchJob,
        mindcaseReady: discoveryCapabilities().some(({ provider, ready }) => provider === "mindcase" && ready),
        workerConnectionRequired: process.env.VERCEL === "1" && !agentServerEnabled(),
        provider: config.provider === "disabled" ? "Local templates" : config.provider === "gemini" ? "Gemini Â· public board facts only" : "Mock Â· public board facts only",
        aiConfigured:
          config.provider === "gemini" && !!process.env.GEMINI_API_KEY,
        sheets: {
          jobMirror: jobSheetMirrorStatus(),
          id: spreadsheetId,
          url:
            "https://docs.google.com/spreadsheets/d/" + spreadsheetId + "/edit",
          configured: !!process.env.GOOGLE_SERVICE_ACCOUNT_FILE,
          lastImport:
            (
              await db.query(
                "SELECT counts,created_at FROM sheet_imports ORDER BY created_at DESC LIMIT 1",
              )
            ).rows[0] || null,
        },
        model: config.provider === "gemini" ? config.model : config.provider === "mock" ? "Deterministic mock" : "No model calls",
        keyConfigured: !!process.env.GEMINI_API_KEY,
        database: config.mode,
        externalDelivery: false,
      },
      limits: {
        concurrency: 1,
        maxModelCalls: config.maxCalls,
        retryLimit: 3,
        remainingQuota: null,
        cost: null,
      },
    });
  });
  app.post("/api/tasks", async (req, res) => {
    const { title, jobId } = z
      .object({
        title: z.string().min(5).max(500),
        jobId: z.string().min(1).max(100),
      })
      .parse(req.body);
    const id = await createTask(db, title, res.locals.user.id, jobId);
    res.status(201).json({ id });
  });
  app.post("/api/tasks/:id/action", async (req, res) => {
    const { action } = z
      .object({ action: z.enum(["cancel", "retry"]) })
      .parse(req.body);
    await db.transaction(async (tx) => {
      const t = (
        await tx.query("SELECT * FROM tasks WHERE id=$1 FOR UPDATE", [
          req.params.id,
        ])
      ).rows[0];
      if (!t) throw Object.assign(new Error("Task not found"), { status: 404 });
      const next = action === "cancel" ? "cancelled" : "queued";
      if (action === "retry" && !["blocked", "failed"].includes(t.status))
        throw Object.assign(
          new Error("Only blocked or failed tasks can be retried"),
          { status: 409 },
        );
      assertTransition(t.status, next);
      if (action === "retry" && t.model_calls >= config.maxCalls)
        throw Object.assign(
          new Error("Task model budget exhausted; create a new bounded task"),
          { status: 409 },
        );
      await tx.query(
        "UPDATE tasks SET status=$2,error=NULL,attempts=0,lease_token=NULL,lease_until=NULL,available_at=now(),updated_at=now() WHERE id=$1",
        [t.id, next],
      );
      if (action === "cancel") {
        await tx.query(
          "UPDATE tasks SET status='cancelled',lease_token=NULL,lease_until=NULL WHERE parent_id=$1 AND status NOT IN ('completed','failed','cancelled')",
          [t.id],
        );
        await tx.query(
          "UPDATE approvals SET status='rejected',reviewed_by=$2,reviewed_at=now(),review_notes='Task cancelled' WHERE task_id=$1 AND status='pending'",
          [t.id, res.locals.user.id],
        );
      }
      await audit(
        tx,
        res.locals.user.id,
        `task.${action}`,
        t.id,
        "Recruiter requested task action",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/approvals/:id/review", async (req, res) => {
    const i = z
      .object({
        decision: z.enum(["approved", "rejected"]),
        draft: z.string().min(20).max(6000),
        notes: z.string().max(2000).default(""),
      })
      .parse(req.body);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    await approve(
      db,
      req.params.id as string,
      res.locals.user.id,
      i.decision,
      i.draft,
      i.notes,
    );
    res.json({ ok: true });
  });
  app.post("/api/approvals/:id/execute", (_req, res) =>
    res.status(403).json({
      error:
        "External delivery is disabled. Approval saves an internal draft only.",
    }),
  );
  app.get("/api/approvals/:id/manual-actions", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const approval = (await db.query("SELECT * FROM approvals WHERE id=$1", [req.params.id])).rows[0];
    if (!approval) return res.status(404).json({ error: "Approval not found" });
    const job = approval.evidence?.jobId ? (await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [approval.evidence.jobId])).rows[0]?.data : null;
    res.json(manualOutreach(approval, job));
  });
  app.patch("/api/agents/:id", async (req, res) => {
    requireRole(res.locals.user.role, ["admin"]);
    const input = z
      .object({
        paused: z.boolean().optional(),
        instructions: z.string().min(10).max(4000).optional(),
        max_calls: z.number().int().min(0).max(3).optional(),
      })
      .parse(req.body);
    await db.transaction(async (tx) => {
      const old = (
        await tx.query("SELECT * FROM agents WHERE id=$1 FOR UPDATE", [
          req.params.id,
        ])
      ).rows[0];
      if (!old)
        throw Object.assign(new Error("Agent not found"), { status: 404 });
      await tx.query(
        "UPDATE agents SET paused=$2,instructions=$3,max_calls=$4 WHERE id=$1",
        [
          req.params.id,
          input.paused ?? old.paused,
          input.instructions ?? old.instructions,
          input.max_calls ?? old.max_calls,
        ],
      );
      await audit(
        tx,
        res.locals.user.id,
        "agent.updated",
        old.id,
        "Agent configuration updated",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/sheets/import", async (_req, res) => {
    requireRole(res.locals.user.role, ["admin"]);
    const entries = await readWorkbook();
    res.json(
      await saveRecords(db, entries, res.locals.user.id, "google-sheets"),
    );
  });
  app.get("/api/records/export/:tab", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const tab = String(req.params.tab),
      headers = schema[tab];
    if (!headers) return res.status(404).json({ error: "Unknown table" });
    const kind = (
      {
        Clients: "client",
        Jobs: "job",
        Candidates: "candidate",
        Placements: "placement",
      } as Record<string, string>
    )[tab];
    const rows = (
      await db.query(
        "SELECT id,data FROM records WHERE kind=$1 ORDER BY created_at",
        [kind],
      )
    ).rows;
    await audit(
      db,
      res.locals.user.id,
      "records.exported",
      tab,
      "Recruitment CSV exported; personal details excluded from activity.",
    );
    res.setHeader("Cache-Control", "no-store");
    res.type("text/csv");
    res.attachment(tab + ".csv");
    res.send(
      csv(
        headers,
        rows.map((r) => ({ ...r.data, id: r.id })),
      ),
    );
  });
  app.get("/api/records/:id", async (req, res) => {
    const record = (
      await db.query(
        "SELECT r.*,COALESCE(v.version,1) AS version FROM records r LEFT JOIN record_versions v ON v.id=r.id WHERE r.id=$1",
        [req.params.id],
      )
    ).rows[0];
    if (!record) return res.status(404).json({ error: "Record not found" });
    res.setHeader("Cache-Control", "no-store");
    res.json(record);
  });
  app.post("/api/records/:id/summarize", rateLimit({ keyGenerator: requestRateKey, windowMs: 60000, limit: 15 }), async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const record = (
      await db.query<{ id: string; kind: string; data: Record<string, unknown> }>(
        "SELECT id, kind, data FROM records WHERE id=$1",
        [req.params.id],
      )
    ).rows[0];
    if (!record) return res.status(404).json({ error: "Record not found" });
    if (record.kind !== "job" && record.kind !== "candidate") {
      return res.status(400).json({ error: "Only job and candidate records can be summarized." });
    }
    const d = record.data ?? {};
    const fields = record.kind === "job"
      ? [
          d.title && `Title: ${d.title}`,
          d.company && `Company: ${d.company}`,
          d.location && `Location: ${d.location}`,
          d.employmentType && `Employment type: ${d.employmentType}`,
          d.experience && `Experience: ${d.experience}`,
          d.skills && `Skills: ${d.skills}`,
          d.description && `Description: ${String(d.description).replace(/<[^>]+>/g, " ")}`,
          d.requirements && `Requirements: ${Array.isArray(d.requirements) ? d.requirements.join("; ") : d.requirements}`,
        ]
      : [
          d.name && `Name: ${d.name}`,
          d.headline && `Headline: ${d.headline}`,
          d.role && `Role: ${d.role}`,
          d.location && `Location: ${d.location}`,
          d.experience && `Experience: ${d.experience}`,
          d.skills && `Skills: ${d.skills}`,
          d.notes && `Notes: ${d.notes}`,
        ];
    const sourceText = fields.filter(Boolean).join("\n").slice(0, 16000);
    if (!sourceText) return res.status(400).json({ error: "No details available to summarize." });
    const output = record.kind === "job"
      ? await buildJobDiscoveryGraph(db).invoke({
          request: { operation: "summarize_job", sourceText, context: "Job details sidebar summary" },
        })
      : await buildCandidateIntakeGraph(db).invoke({
          request: { operation: "summarize_candidate", sourceText, context: "Candidate details sidebar summary" },
        });
    return res.json(output.result);
  });
  app.post("/api/records", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const i = z
      .object({
        kind: z.enum(["client", "job", "candidate", "placement"]),
        data: z.record(z.string(), z.unknown()),
      })
      .parse(req.body);
    const exists = (
      await db.query("SELECT id FROM records WHERE id=$1", [i.data.id])
    ).rows.length;
    if (exists)
      return res
        .status(409)
        .json({ error: "Record ID already exists; use Edit" });
    res
      .status(201)
      .json(await saveRecords(db, [i], res.locals.user.id, "dashboard"));
  });
  app.patch("/api/records/:id", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const i = z
      .object({
        kind: z.enum(["client", "job", "candidate", "placement"]),
        data: z.record(z.string(), z.unknown()),
        version: z.number().int().positive(),
      })
      .parse(req.body);
    if (i.data.id !== req.params.id)
      return res.status(400).json({ error: "Record ID cannot be changed" });
    if (
      !(await db.query("SELECT id FROM records WHERE id=$1", [req.params.id]))
        .rows.length
    )
      return res.status(404).json({ error: "Record not found" });
    res.json(
      await saveRecords(db, [i], res.locals.user.id, "dashboard", i.version),
    );
  });
  app.post("/api/users", async (req, res) => {
    requireRole(res.locals.user.role, ["admin"]);
    const i = z
      .object({
        name: z.string().min(2).max(160),
        email: z.email(),
        password: z.string().min(14).max(200),
        role: z.enum(["admin", "recruiter", "client"]),
        clientId: z.string().max(100).optional(),
      })
      .parse(req.body);
    if (
      (
        await db.query("SELECT id FROM users WHERE email=$1", [
          i.email.toLowerCase(),
        ])
      ).rows.length
    )
      return res.status(409).json({ error: "Email already registered" });
    if (
      i.role === "client" &&
      (!i.clientId ||
        !(
          await db.query(
            "SELECT id FROM records WHERE id=$1 AND kind='client'",
            [i.clientId],
          )
        ).rows.length)
    )
      return res
        .status(400)
        .json({ error: "Client accounts require a valid client record" });
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO users(id,name,email,password_hash,role,client_record_id) VALUES($1,$2,$3,$4,$5,$6)",
        [
          id,
          i.name,
          i.email.toLowerCase(),
          hashPassword(i.password),
          i.role,
          i.role === "client" ? i.clientId : null,
        ],
      );
      await audit(
        tx,
        res.locals.user.id,
        "user.created",
        id,
        "Workspace account created",
      );
    });
    res.status(201).json({ id });
  });
  app.patch("/api/users/:id/login", async (req, res) => {
    requireRole(res.locals.user.role, ["admin"]);
    const i = z
      .object({
        email: z.email(),
        password: z.string().min(14).max(200),
      })
      .strict()
      .parse(req.body);
    const email = i.email.toLowerCase();
    await db.transaction(async (tx) => {
      const target = (
        await tx.query(
          "SELECT id FROM users WHERE id=$1 AND password_hash<>'disabled' FOR UPDATE",
          [req.params.id],
        )
      ).rows[0];
      if (!target)
        throw Object.assign(new Error("Active account not found"), {
          status: 404,
        });
      if (
        (
          await tx.query("SELECT id FROM users WHERE email=$1 AND id<>$2", [
            email,
            target.id,
          ])
        ).rows.length
      )
        throw Object.assign(new Error("Email already registered"), {
          status: 409,
        });
      await tx.query(
        "UPDATE users SET email=$2,password_hash=$3 WHERE id=$1",
        [target.id, email, hashPassword(i.password)],
      );
      await tx.query("DELETE FROM sessions WHERE user_id=$1", [target.id]);
      await audit(
        tx,
        res.locals.user.id,
        "user.login_updated",
        target.id,
        "Account login updated; active sessions revoked.",
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/jobs/import", async (req, res) =>
    res.json(await importJob(db, req.body, res.locals.user.id)),
  );
  app.post(
    "/api/sources/import",
    rateLimit({ keyGenerator: requestRateKey, windowMs: 60000, limit: 6 }),
    async (req, res) => {
      requireRole(res.locals.user.role, ["admin", "recruiter"]);
      const input = z
        .object({
          provider: z.enum(["greenhouse", "lever", "ashby"]),
          board: z.string().regex(/^[a-z0-9_-]{1,80}$/i),
          companyName: z.string().trim().min(2).max(200),
        })
        .strict()
        .parse(req.body);
      res.json(await importPublicBoard(db, input, res.locals.user.id));
    },
  );
  app.post("/api/sources/greenhouse", async (req, res) => {
    const { board } = z
      .object({ board: z.string().min(1).max(80) })
      .parse(req.body);
    res.json(await greenhouse(db, board, res.locals.user.id));
  });
  app.patch("/api/jobs/:id/contact", async (req, res) => {
    const input = contactSchema.parse(req.body);
    await db.transaction(async (tx) => {
      const r = (
        await tx.query(
          "SELECT * FROM records WHERE id=$1 AND kind='job' FOR UPDATE",
          [req.params.id],
        )
      ).rows[0];
      if (!r) throw Object.assign(new Error("Job not found"), { status: 404 });
      await tx.query("UPDATE records SET data=$2 WHERE id=$1", [
        r.id,
        JSON.stringify({
          ...r.data,
          ...input,
          contactVerifiedBy: res.locals.user.id,
          contactVerifiedAt: new Date().toISOString(),
        }),
      ]);
      await tx.query(
        "UPDATE records SET data=data || $2::jsonb WHERE kind='client' AND lower(data->>'name')=lower($1)",
        [
          r.data.company,
          JSON.stringify({
            ...input,
            contactVerifiedBy: res.locals.user.id,
            contactVerifiedAt: new Date().toISOString(),
          }),
        ],
      );
      await audit(
        tx,
        res.locals.user.id,
        "contact.evidence_recorded",
        r.id,
        "Published contact evidence and recruiter verification notes recorded; no automated verification asserted.",
      );
    });
    res.json({ ok: true });
  });
  app.get("/api/jobs/:id/post-preview", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await previewRecruitmentPost(db, req.params.id));
  });
  app.post("/api/jobs/:id/draft", async (req, res) => {
    const { kind, body } = z
      .object({ kind: z.enum(["client_email_draft", "recruitment_post"]), body: z.string().trim().min(1).max(5000).optional() })
      .parse(req.body);
    res
      .status(201)
      .json(
        await createRecruitmentDraft(
          db,
          req.params.id as string,
          kind,
          res.locals.user.id,
          body,
        ),
      );
  });
  app.patch("/api/jobs/:id/confirmation", async (req, res) => {
    const input = z
      .object({
        vacancyConfirmed: z.boolean(),
        serviceAgreed: z.boolean(),
        confirmationNotes: z.string().min(10).max(2000),
      })
      .parse(req.body);
    const confirmed = await db.transaction(async (tx) => {
      const confirmedAt = new Date().toISOString();
      const r = (
        await tx.query(
          "SELECT * FROM records WHERE id=$1 AND kind='job' FOR UPDATE",
          [req.params.id],
        )
      ).rows[0];
      if (!r) throw Object.assign(new Error("Job not found"), { status: 404 });
      await tx.query("UPDATE records SET data=$2 WHERE id=$1", [
        r.id,
        JSON.stringify({
          ...r.data,
          ...input,
          confirmedBy: res.locals.user.id,
          confirmedAt,
        }),
      ]);
      await audit(
        tx,
        res.locals.user.id,
        "vacancy.confirmed",
        r.id,
        "Vacancy and service agreement evidence recorded by recruiter",
      );
      if (input.vacancyConfirmed && r.data.vacancyConfirmed !== true) return { jobId: String(r.id), confirmedAt };
    });
    const matchRunId = confirmed && startConfirmedJobMatch(db, confirmed);
    res.json({ ok: true, ...(matchRunId ? { matchRunId } : {}) });
  });
  app.get("/api/resumes/:id", async (req, res) => {
    const r = (
      await db.query("SELECT * FROM records WHERE id=$1 AND kind='resume'", [
        req.params.id,
      ])
    ).rows[0];
    if (!r) return res.status(404).json({ error: "Resume not found" });
    await audit(
      db,
      res.locals.user.id,
      "resume.accessed",
      r.id,
      "Private resume downloaded",
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Type",
      r.data.type === "pdf" ? "application/pdf" : "text/plain",
    );
    res.setHeader(
      "Content-Disposition",
      `${req.query.view === "inline" ? "inline" : "attachment"}; filename="resume.${r.data.type === "pdf" ? "pdf" : "txt"}"`,
    );
    res.send(await resumeStorage(db).get(r.id));
  });
  app.post("/api/matches", async (req, res) => {
    const { jobId, candidateId } = z
      .object({ jobId: z.string(), candidateId: z.string() })
      .parse(req.body);
    const job = (
      await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [
        jobId,
      ])
    ).rows[0]?.data;
    const candidate = (
      await db.query(
        "SELECT data FROM records WHERE id=$1 AND kind='candidate'",
        [candidateId],
      )
    ).rows[0]?.data;
    if (!job || !candidate)
      return res.status(404).json({ error: "Job or candidate not found" });
    if (!job.vacancyConfirmed || !job.serviceAgreed)
      return res.status(409).json({ error: "Confirm the vacancy and service agreement before preparing a match" });
    if (candidate.consent !== true && candidate.consent !== "true")
      return res.status(409).json({ error: "Candidate consent is required before preparing a match" });
    const criteria = matchEvidence(
      job.requirements || [],
      candidate.experience || "",
    );
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.query("INSERT INTO records(id,kind,data) VALUES($1,$2,$3)", [
        id,
        "match",
        JSON.stringify({
          jobId,
          candidateId,
          criteria,
          decision: "Human review required",
          synthetic: !!candidate.synthetic,
          method: "Local keyword evidence; no AI inference",
        }),
      ]);
      await audit(
        tx,
        res.locals.user.id,
        "match.suggested",
        id,
        "Job-related evidence assembled; no selection or rejection performed",
      );
    });
    res.json({ id, criteria });
  });
  const hasJobContact = (job: Record<string, any> | undefined): boolean =>
    Boolean(
      job?.vacancyConfirmed === true ||
      (typeof job?.contactEmail === "string" && job.contactEmail.trim()) ||
      (typeof job?.email === "string" && job.email.trim()) ||
      (typeof job?.contactPhone === "string" && job.contactPhone.trim()) ||
      (typeof job?.phone === "string" && job.phone.trim()),
    );
  let vectorSearchRunning = false;
  app.post("/api/matches/revise-criteria", rateLimit({ keyGenerator: requestRateKey, windowMs: 60000, limit: 8 }), async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const input = criteriaRevisionRequest.parse(req.body);
    const job = (await db.query(
      "SELECT data FROM records WHERE id=$1 AND kind='job'", [input.jobId],
    )).rows[0]?.data;
    if (!job || job.retiredDiscoveryProvider || job.removedByRecruiter || !hasJobContact(job))
      return res.status(409).json({ error: "Select a confirmed job to revise its criteria." });
    const output = await buildMatchEvidenceGraph({ db }).invoke({
      request: { operation: "revise_criteria", job, input },
    });
    res.json(output.result);
  });
  app.get("/api/jobs/:id/agent-match", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    await ensureHostedJobOutputs(db);
    const includeLinkedIn = req.query.details === "1";
    if (includeLinkedIn) await initializeHostedCandidateSourcing(db);
    const result = await readRankMatch(db, req.params.id, includeLinkedIn);
    if (!result) return res.status(404).json({ error: "Confirmed job not found." });
    if (includeLinkedIn && (result.state === "queued" || result.state === "retrying") && result.rankEnabled) {
      void matchConfirmedJob(db, randomUUID(), req.params.id).catch((err) => console.warn("Agent match on-demand failed:", err?.message));
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  });
  app.get("/api/rank/stages", async (_req, res) => {
    await ensureRankStageStorage(db);
    const { rows } = await db.query<{ id: string }>(
      "SELECT r.id FROM records r JOIN hosted_job_outputs o ON o.job_id=r.id WHERE o.rank_enabled AND " + confirmedMatchJob,
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({ inProgressJobIds: rows.map(({ id }) => id) });
  });
  app.get("/api/rank/job-statuses", async (_req, res) => {
    await ensureHostedJobOutputs(db);
    await initializeHostedCandidateSourcing(db);
    res.setHeader("Cache-Control", "no-store");
    res.json({ jobs: await readRankJobStatuses(db) });
  });
  app.get("/api/pitch/jobs", async (_req, res) => {
    await ensureRankStageStorage(db);
    const { rows } = await db.query<{ id: string }>(
      "SELECT r.id FROM records r JOIN hosted_job_outputs o ON o.job_id=r.id WHERE o.pitched_at IS NOT NULL AND " +
      confirmedMatchJob + " ORDER BY o.pitched_at DESC, r.id",
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({ jobIds: rows.map(({ id }) => id) });
  });
  app.put("/api/pitch/jobs/:id", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    await ensureRankStageStorage(db);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    const { rows } = await db.query(
      "INSERT INTO hosted_job_outputs(job_id,pitched_at) SELECT r.id,now() FROM records r WHERE r.id=$1 AND " +
      confirmedMatchJob + " ON CONFLICT(job_id) DO UPDATE SET pitched_at=COALESCE(hosted_job_outputs.pitched_at,EXCLUDED.pitched_at) RETURNING job_id",
      [jobId],
    );
    if (!rows.length) return res.status(404).json({ error: "Rank job not found." });
    res.json({ jobId });
  });
  app.put("/api/jobs/:id/agent-match/enabled", async (req, res) => {
    await ensureRankStageStorage(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    await setRankJobEnabled(db, jobId, enabled);
    if (enabled) {
      void ensureHostedJobOutputs(db)
        .then(() => matchConfirmedJob(db, randomUUID(), jobId))
        .catch((err) => console.warn("Agent match start failed:", err?.message));
    }
    res.json({ job_id: jobId, rankEnabled: enabled });
  });
  app.post("/api/jobs/:id/agent-match/scorecard-refresh", rateLimit({ keyGenerator: requestRateKey, windowMs: 60000, limit: 8 }), async (req, res) => {
    await ensureHostedJobOutputs(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    await requestAgentScorecard(db, z.string().min(1).max(150).parse(req.params.id));
    res.status(202).json({ queued: true });
  });
  app.post("/api/jobs/:id/agent-match/rerun", rateLimit({ keyGenerator: requestRateKey, windowMs: 60000, limit: 8 }), async (req, res) => {
    await ensureHostedJobOutputs(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    await db.query(
      "INSERT INTO hosted_job_outputs(job_id) VALUES($1) ON CONFLICT(job_id) DO UPDATE SET match_version=NULL,lease_token=NULL,lease_until=NULL " +
      "WHERE hosted_job_outputs.lease_token IS NULL OR hosted_job_outputs.lease_until<=now()",
      [jobId],
    );
    void matchConfirmedJob(db, randomUUID(), jobId).catch((err) => console.warn("Agent match rerun failed:", err?.message));
    res.status(202).json({ queued: true });
  });
  app.get("/api/jobs/:id/match-scorecard", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    await ensureHostedJobOutputs(db);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    const job = (await db.query("SELECT r.data FROM records r WHERE r.id=$1 AND " + confirmedMatchJob, [jobId])).rows[0];
    if (!job) return res.status(404).json({ error: "Confirmed job not found." });
    res.setHeader("Cache-Control", "no-store");
    return res.json(await currentScorecard(db, jobId) ?? draftJobScorecard(job.data));
  });
  app.get("/api/jobs/:id/match-scorecard/revisions", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    await ensureHostedJobOutputs(db);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    const job = (await db.query("SELECT r.data FROM records r WHERE r.id=$1 AND " + confirmedMatchJob, [jobId])).rows[0];
    if (!job) return res.status(404).json({ error: "Confirmed job not found." });
    res.setHeader("Cache-Control", "no-store");
    const revisions = await listScorecards(db, jobId);
    return res.json({ revisions: revisions.length ? revisions : [draftJobScorecard(job.data)] });
  });
  app.put("/api/jobs/:id/match-scorecard", async (req, res) => {
    await ensureHostedJobOutputs(db);
    const user = res.locals.user;
    requireRole(user.role, ["admin", "recruiter"]);
    const output = await buildMatchEvidenceGraph({ db }).invoke({
      request: {
        operation: "save_scorecard",
        jobId: req.params.id,
        edit: scorecardEdit.parse(req.body),
        userId: user.id,
      },
    });
    res.json(output.result);
  });
  recruiterWorkspaceRoutes(app, db);
  candidateSourcingRoutes(app, db);
  jobShortlistRoutes(app, db);
  app.put("/api/jobs/:id/agent-match/placement", async (req, res) => {
    await ensureHostedJobOutputs(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    const body = z
      .object({
        resumeHash: z.string().trim().min(1).max(200),
        candidateName: z.string().min(1).max(200),
        fileName: z.string().max(260).optional(),
        cvScore: z.number().nullable().optional(),
        passed: z.boolean(),
      })
      .parse(req.body);
    const job = (
      await db.query("SELECT id, data FROM records WHERE id=$1 AND kind='job'", [jobId])
    ).rows[0];
    if (!job) return res.status(404).json({ error: "Confirmed job not found." });
    const placementId =
      "pl_" + createHash("sha256").update(`${job.id}:${body.resumeHash}`).digest("hex").slice(0, 24);
    await db.transaction(async (tx) => {
      if (body.passed) {
        const matchedCandidate = (
          await tx.query(
            "SELECT id FROM records WHERE kind='candidate' AND (data->>'resumeHash'=$1 OR lower(data->>'name')=lower($2)) LIMIT 1",
            [body.resumeHash, body.candidateName],
          )
        ).rows[0];
        const placementData = {
          id: placementId,
          jobId: job.id,
          clientId: job.data.clientId || "",
          candidateId: matchedCandidate?.id || body.resumeHash,
          resumeHash: body.resumeHash,
          candidateName: body.candidateName,
          fileName: body.fileName ?? "",
          cvScore: body.cvScore ?? null,
          jobTitle: job.data.title ?? "",
          company: job.data.company ?? "",
          location: job.data.location ?? "",
          status: "Passed",
          source: "agent_match",
          passedAt: new Date().toISOString(),
        };
        await tx.query(
          "INSERT INTO records(id,kind,data,fingerprint) VALUES($1,'placement',$2,NULL) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data",
          [placementId, JSON.stringify(placementData)],
        );
        await tx.query(
          "INSERT INTO record_versions(id,version) VALUES($1,1) ON CONFLICT(id) DO NOTHING",
          [placementId],
        );
        await audit(
          tx,
          res.locals.user.id,
          "placement.passed",
          placementId,
          "Candidate marked Passed in Agent Match and added to Placements.",
        );
      } else {
        await tx.query("DELETE FROM record_versions WHERE id=$1", [placementId]);
        await tx.query("DELETE FROM records WHERE id=$1 AND kind='placement'", [placementId]);
        await audit(
          tx,
          res.locals.user.id,
          "placement.waiting",
          placementId,
          "Candidate returned to Waiting in Agent Match.",
        );
      }
    });
    res.json({ ok: true, id: placementId, passed: body.passed });
  });
  app.get("/api/jobs/:id/automatic-matches", async (req, res) => {
    await ensureHostedJobOutputs(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const output = await automaticMatchOutput(db, req.params.id);
    if (!output) return res.sendStatus(404);
    res.setHeader("Cache-Control", "no-store");
    res.json({ jobId: req.params.id, matchedAt: output.matched_at, ...(output.matching ?? { state: "pending", total: 0, matches: [] }) });
  });
  app.post("/api/matches/vector-search", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const index = typeof resumeIndex === "object" ? resumeIndex : undefined;
    if (!index?.matchJob) {
      return res.status(404).json({ error: "Resume matching is available only with the local dev index enabled." });
    }
    const { jobId, topK, criteria, instruction } = z.object({
      jobId: z.string().trim().min(1).max(150),
      topK: z.number().int().min(1).max(20).default(10),
      instruction: z.string().trim().max(600).optional(),
      criteria: matchCriteria.optional(),
    }).strict().refine(({ criteria, instruction }) => !criteria ||
      criteria.mustHaves.length + criteria.niceToHaves.length > 0 || /\p{L}/u.test(instruction ?? ""),
      "Enter at least one hiring criterion or a search instruction.").parse(req.body);
    if (instruction && /\b(?:exclude|avoid|without|no candidates|do not show|don.t show)\b/i.test(instruction)) {
      return res.status(400).json({ error: "Describe the experience you want to prioritize. Search instructions are positive preferences." });
    }
    const job = (await db.query(
      "SELECT data FROM records WHERE id=$1 AND kind='job'", [jobId],
    )).rows[0]?.data;
    if (!job || job.retiredDiscoveryProvider || job.removedByRecruiter) {
      return res.status(404).json({ error: "Job vacancy not found." });
    }
    if (!hasJobContact(job)) {
      return res.status(409).json({ error: "Confirm the vacancy before matching resumes." });
    }
    if (vectorSearchRunning) {
      return res.status(429).json({ error: "Another resume search is in progress. Try again shortly." });
    }
    vectorSearchRunning = true;
    try {
      const matches = await index.matchJob({
        id: jobId,
        title: typeof job.title === "string" ? job.title : "",
        requirements: criteria?.mustHaves ?? (Array.isArray(job.requirements)
          ? job.requirements.filter((value: unknown): value is string => typeof value === "string" && !!value.trim()).slice(0, 12).map((value: string) => value.trim().slice(0, 350))
          : []),
        niceToHaves: criteria?.niceToHaves ?? (instruction ? [] : undefined),
        instruction,
        description: typeof job.description === "string" ? job.description : "",
      }, topK);
      res.json({ jobId, matches });
    } catch {
      res.status(503).json({ error: "The resume index is temporarily unavailable. Check Talent â†’ Resumes and try again." });
    } finally {
      vectorSearchRunning = false;
    }
  });
  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err instanceof z.ZodError)
        return res
          .status(400)
          .json({ error: err.issues.map((x) => x.message).join("; ") });
      if (err instanceof multer.MulterError)
        return res
          .status(400)
          .json({ error: "Invalid upload or file exceeds 3 MB" });
      res.status(err.status || 500).json({
        error: err.status
          ? err.message
          : "The operation could not be completed. Please try again.",
      });
    },
  );
  return app;
}
