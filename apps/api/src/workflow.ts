import { randomUUID } from "node:crypto";
import { audit, type Database, type Sql } from "./db.js";
import { fixtureJobs } from "./seed.js";
import { matchEvidence } from "./recruitment.js";
import { config } from "./config.js";
import { provider, ProviderError, type AiProvider } from "./provider.js";
import { boardFromJobUrl, fetchPublicBoard, publishedContactEmail } from "./sources.js";
import { recordSourceRequest } from "./discovery-metrics.js";
export const terminal = ["completed", "failed", "cancelled"];
export function assertTransition(from: string, to: string) {
  const allowed: Record<string, string[]> = {
    queued: ["running", "cancelled"],
    running: [
      "queued",
      "waiting_for_approval",
      "completed",
      "blocked",
      "failed",
      "cancelled",
    ],
    waiting_for_approval: ["queued", "cancelled"],
    blocked: ["queued", "cancelled"],
    failed: ["queued", "cancelled"],
    completed: [],
    cancelled: [],
  };
  if (!allowed[from]?.includes(to))
    throw Object.assign(new Error(`Cannot move ${from} to ${to}`), {
      status: 409,
    });
}
export async function createTask(
  db: Database,
  title: string,
  userId: string,
  jobId?: string,
) {
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.query(
      "INSERT INTO tasks(id,title,status,agent_id,created_by) VALUES($1,$2,$3,$4,$5)",
      [id, title, "queued", "coordinator", userId],
    );
    if (jobId) {
      if (
        !(
          await tx.query("SELECT id FROM records WHERE id=$1 AND kind='job'", [
            jobId,
          ])
        ).rows.length
      )
        throw Object.assign(new Error("Choose an existing job"), {
          status: 400,
        });
      await tx.query("UPDATE tasks SET result=$2 WHERE id=$1", [
        id,
        JSON.stringify({ context: { operational: true, jobId } }),
      ]);
    }
    await audit(
      tx,
      userId,
      "task.created",
      id,
      "Recruiter requested a bounded recruitment task",
    );
  });
  return id;
}
export async function approve(
  db: Database,
  id: string,
  userId: string,
  decision: "approved" | "rejected",
  draft: string,
  notes: string,
) {
  return db.transaction(async (tx) => {
    const a = (
      await tx.query("SELECT * FROM approvals WHERE id=$1 FOR UPDATE", [id])
    ).rows[0];
    if (!a || a.status !== "pending")
      throw Object.assign(new Error("Approval is no longer pending"), {
        status: 409,
      });
    const t = (
      await tx.query("SELECT * FROM tasks WHERE id=$1 FOR UPDATE", [a.task_id])
    ).rows[0];
    if (t.status !== "waiting_for_approval")
      throw Object.assign(new Error("Task is not waiting for review"), {
        status: 409,
      });
    await tx.query(
      "UPDATE approvals SET status=$2,draft=$3,review_notes=$4,reviewed_by=$5,reviewed_at=now() WHERE id=$1",
      [id, decision, draft, notes, userId],
    );
    await tx.query(
      "UPDATE tasks SET status=$2,step=3,agent_id='coordination',available_at=now(),updated_at=now() WHERE id=$1",
      [a.task_id, decision === "approved" ? "queued" : "cancelled"],
    );
    await audit(
      tx,
      userId,
      `approval.${decision}`,
      id,
      decision === "approved"
        ? "Draft approved as an internal deliverable; no external delivery."
        : notes || "Draft rejected",
    );
  });
}
export async function claim(db: Database) {
  return db.transaction(async (tx) => {
    // PostgreSQL serializes all claimers; embedded mode already serializes transactions.
    if (db.mode === "postgres")
      await tx.query("SELECT pg_advisory_xact_lock(724019)");
    const recovered = await tx.query(
      "UPDATE tasks SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,lease_token=NULL,lease_until=NULL,error='Recovered expired worker lease',updated_at=now() WHERE status='running' AND lease_until<now() RETURNING id",
    );
    for (const r of recovered.rows)
      await audit(
        tx,
        "worker",
        "task.recovered",
        r.id,
        "Expired lease recovered; reserved model calls remain counted.",
      );
    const dependencies = await tx.query(
      "UPDATE tasks SET status='blocked',error='A required subtask is blocked, failed or cancelled',updated_at=now() WHERE status='queued' AND depends_on IN (SELECT id FROM tasks WHERE status IN ('blocked','failed','cancelled')) RETURNING id",
    );
    for (const r of dependencies.rows)
      await audit(
        tx,
        "coordinator",
        "dependency.blocked",
        r.id,
        "Required subtask needs recruiter attention.",
      );
    if (
      (await tx.query("SELECT id FROM tasks WHERE status='running' AND agent_id<>'contact_research' LIMIT 1"))
        .rows.length
    )
      return null;
    const t = (
      await tx.query(
        "SELECT t.* FROM tasks t JOIN agents a ON a.id=t.agent_id WHERE t.agent_id<>'contact_research' AND t.status='queued' AND t.available_at<=now() AND a.paused=false AND (t.depends_on IS NULL OR EXISTS(SELECT 1 FROM tasks d WHERE d.id=t.depends_on AND d.status='completed')) ORDER BY t.created_at FOR UPDATE OF t SKIP LOCKED LIMIT 1",
      )
    ).rows[0];
    if (!t) return null;
    const token = randomUUID();
    await tx.query(
      "UPDATE tasks SET status='running',attempts=attempts+1,lease_token=$2,lease_until=now()+interval '90 seconds',updated_at=now() WHERE id=$1",
      [t.id, token],
    );
    await audit(
      tx,
      "worker",
      "task.running",
      t.id,
      `Executing step ${t.step + 1}`,
    );
    return { ...t, lease_token: token, attempts: t.attempts + 1 };
  });
}
async function owned(tx: Sql, t: any) {
  return (
    await tx.query(
      "SELECT * FROM tasks WHERE id=$1 AND lease_token=$2 AND status='running' AND lease_until>now() FOR UPDATE",
      [t.id, t.lease_token],
    )
  ).rows[0];
}
export function checkTool(agent: any, tool: string) {
  if (agent.paused || !agent.tools.includes(tool))
    throw new ProviderError(
      "configuration",
      "Agent is paused or lacks the required tool permission",
    );
}
export async function tick(db: Database, ai?: AiProvider) {
  const t = await claim(db);
  if (!t) return false;
  try {
    if (t.result?.context?.mandateId && t.step !== 3)
      return await mandateReview(db, t);
    if (t.result?.context?.operational && t.step !== 3)
      return await operationalTick(db, t, ai);
    if (!ai && t.step !== 3)
      throw new ProviderError(
        "configuration",
        "Legacy demo tasks are disabled. Create a task for an existing job.",
      );
    if (t.parent_id) {
      await db.transaction(async (tx) => {
        if (!(await owned(tx, t))) return;
        const agent = (
          await tx.query("SELECT * FROM agents WHERE id=$1", [t.agent_id])
        ).rows[0];
        checkTool(
          agent,
          t.agent_id === "discovery" ? "import_synthetic" : "suggest_match",
        );
        const result =
          t.agent_id === "discovery"
            ? {
                summary:
                  "Reviewed four synthetic Singapore vacancies across accounting, logistics, healthcare and hospitality. No published contact evidence is available.",
                jobs: fixtureJobs.map((j) => ({
                  id: j.id,
                  sourceUrl: j.sourceUrl,
                  contactVerification: j.contactVerification,
                })),
              }
            : {
                summary:
                  "Sample Applicant 01 has documented financial reporting, month-end closing and Excel evidence. Dates and depth require recruiter review.",
                criteria: [
                  {
                    criterion: "Financial reporting",
                    evidence:
                      "Prepared financial reporting and month-end closing using Excel for a regional finance team.",
                    missingInformation: "Employment dates and reporting scope",
                    uncertainty: "Synthetic keyword evidence only",
                  },
                ],
                decision: "Human review required",
              };
        await tx.query(
          "UPDATE tasks SET status='completed',tool_calls=tool_calls+1,result=$3,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [t.id, t.lease_token, JSON.stringify(result)],
        );
        await audit(tx, t.agent_id, "subtask.completed", t.id, t.title);
      });
      return true;
    }
    if (t.step === 0) {
      await db.transaction(async (tx) => {
        if (!(await owned(tx, t))) return;
        const a = (
          await tx.query("SELECT * FROM agents WHERE id=$1", ["coordinator"])
        ).rows[0];
        checkTool(a, "decompose");
        const research = randomUUID(),
          matching = randomUUID();
        for (const [id, title, agent, dependency] of [
          [
            research,
            "Review synthetic Singapore vacancies and company evidence",
            "discovery",
            null,
          ],
          [
            matching,
            "Compare synthetic applicant evidence with job criteria",
            "intake",
            research,
          ],
        ])
          await tx.query(
            "INSERT INTO tasks(id,title,status,agent_id,parent_id,depends_on,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
            [id, title, "queued", agent, t.id, dependency, t.created_by],
          );
        await tx.query(
          "UPDATE tasks SET status='queued',step=1,attempts=0,agent_id='coordination',depends_on=$3,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
          [t.id, t.lease_token, matching],
        );
        await audit(
          tx,
          "coordinator",
          "task.decomposed",
          t.id,
          "Research and matching subtasks assigned with explicit dependency. Demo uses fixed synthetic fixtures.",
        );
      });
      return true;
    }
    if (t.step === 1) {
      const allowed = await db.transaction(async (tx) => {
        const current = await owned(tx, t);
        if (!current) return false;
        const a = (
          await tx.query("SELECT * FROM agents WHERE id=$1", [t.agent_id])
        ).rows[0];
        checkTool(a, "draft_communication");
        if (current.model_calls >= Math.min(config.maxCalls, a.max_calls))
          throw new ProviderError(
            "configuration",
            "Model call limit exhausted",
          );
        await tx.query(
          "UPDATE tasks SET model_calls=model_calls+1,tool_calls=tool_calls+1 WHERE id=$1",
          [t.id],
        );
        await tx.query(
          "INSERT INTO usage(id,task_id,provider,model,outcome) VALUES($1,$2,$3,$4,$5)",
          [t.lease_token, t.id, ai!.name, ai!.model, "reserved"],
        );
        return true;
      });
      if (!allowed) return true;
      const out = await ai!.draftSynthetic();
      await db.transaction(async (tx) => {
        if (!(await owned(tx, t))) return;
        await tx.query(
          "UPDATE usage SET outcome=$2,input_tokens=$3,output_tokens=$4 WHERE id=$1",
          [
            t.lease_token,
            "success",
            out.inputTokens ?? null,
            out.outputTokens ?? null,
          ],
        );
        await tx.query(
          "INSERT INTO approvals(id,task_id,kind,status,draft,evidence) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(task_id) DO NOTHING",
          [
            randomUUID(),
            t.id,
            "client_email_draft",
            "pending",
            out.result.draft,
            JSON.stringify({
              sourceUrl: fixtureJobs[0].sourceUrl,
              synthetic: true,
              contactVerified: false,
              missingInformation: out.result.missingInformation,
            }),
          ],
        );
        await tx.query(
          "UPDATE tasks SET status='waiting_for_approval',step=2,result=$3,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [
            t.id,
            t.lease_token,
            JSON.stringify({
              summary:
                "Client enquiry draft prepared. Recipient and contact evidence are missing.",
              ...out.result,
            }),
          ],
        );
        await audit(
          tx,
          "coordination",
          "approval.requested",
          t.id,
          "Recruiter review required. External sending is disabled.",
        );
      });
      return true;
    }
    if (t.step === 3) {
      await db.transaction(async (tx) => {
        if (!(await owned(tx, t))) return;
        const a = (
          await tx.query(
            "SELECT * FROM approvals WHERE task_id=$1 AND status='approved'",
            [t.id],
          )
        ).rows[0];
        if (!a)
          throw new ProviderError(
            "configuration",
            "Backend approval check failed",
          );
        await tx.query(
          "UPDATE tasks SET status='completed',result=$3,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [
            t.id,
            t.lease_token,
            JSON.stringify({
              summary:
                "Reviewed recruitment draft saved as an internal deliverable. External sending and publishing remain disabled.",
              kind: a.kind,
              jobId: a.evidence.jobId || null,
              draft: a.draft,
              delivery: "Not sent; external delivery disabled",
            }),
          ],
        );
        await audit(
          tx,
          "worker",
          "task.completed",
          t.id,
          "Approved internal deliverable saved. No email or post sent.",
        );
      });
      return true;
    }
    throw new ProviderError("invalid", "Unknown workflow step");
  } catch (e) {
    const pe =
      e instanceof ProviderError
        ? e
        : new ProviderError("invalid", "Workflow operation failed");
    await db.transaction(async (tx) => {
      if (!(await owned(tx, t))) return;
      const retry = pe.code === "temporary" && t.attempts < 3;
      await tx.query("UPDATE usage SET outcome=$2 WHERE id=$1", [
        t.lease_token,
        pe.code,
      ]);
      await tx.query(
        "UPDATE tasks SET status=$3,error=$4,available_at=now()+($5::integer * interval '1 second'),lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
        [
          t.id,
          t.lease_token,
          retry
            ? "queued"
            : pe.code === "quota" || pe.code === "configuration"
              ? "blocked"
              : "failed",
          pe.message,
          Math.min(60, 2 ** t.attempts * 5),
        ],
      );
      await audit(
        tx,
        "worker",
        retry ? "task.retry_scheduled" : "task.blocked",
        t.id,
        pe.message,
      );
    });
    return true;
  }
}
export function startWorker(db: Database) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(db, config.provider === "disabled" ? undefined : provider());
    } catch {
      console.error("Worker database operation failed; will retry polling.");
    } finally {
      busy = false;
    }
  }, 1000);
  return () => clearInterval(timer);
}

async function operationalTick(db: Database, t: any, ai?: AiProvider) {
  let liveContact: { contactEmail?: string; contactEvidenceUrl?: string } = {};
  let sourceCheck = "This source does not support automatic contact refresh.";
  let aiDraft: {result: {draft: string; missingInformation: string[]}; inputTokens?: number; outputTokens?: number} | undefined;
  if (!t.parent_id && t.step === 1 && ai) {
    if (!ai.draftPublicJob) throw new ProviderError("configuration", "Configured provider does not support public job drafts");
    const stored = (await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [t.result.context.jobId])).rows[0]?.data;
    const board = boardFromJobUrl(stored?.sourceUrl || "");
    if (!board) throw new ProviderError("configuration", "AI drafting requires a supported public job board; use local templates for other sources.");
    let published;
    try { published = (await fetchPublicBoard(board, () => recordSourceRequest(db, board.provider))).proposals.find((p: any) => p.sourceUrl === stored.sourceUrl); }
    catch { throw new ProviderError("temporary", "Public board unavailable; retry scheduled."); }
    if (!published) throw new ProviderError("configuration", "Job is no longer available in the public board response.");
    const reserved = await db.transaction(async tx => {
      const current = await owned(tx, t);
      if (!current) return false;
      const agent = (await tx.query("SELECT * FROM agents WHERE id=$1", [t.agent_id])).rows[0];
      checkTool(agent, "draft_communication");
      if (current.model_calls >= Math.min(config.maxCalls, agent.max_calls)) throw new ProviderError("configuration", "Model call limit exhausted");
      await tx.query("UPDATE tasks SET model_calls=model_calls+1 WHERE id=$1", [t.id]);
      await tx.query("INSERT INTO usage(id,task_id,provider,model,outcome) VALUES($1,$2,$3,$4,$5)", [t.lease_token, t.id, ai.name, ai.model, "reserved"]);
      return true;
    });
    if (!reserved) return true;
    aiDraft = await ai.draftPublicJob({title: published.title.slice(0,160), company: board.board, location: published.location.slice(0,160)});
  }
  if (t.parent_id && t.agent_id === "discovery") {
    const agent = (await db.query("SELECT * FROM agents WHERE id=$1", [t.agent_id])).rows[0];
    checkTool(agent, "review_records");
    const job = (await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [t.result.context.jobId])).rows[0]?.data;
    const board = boardFromJobUrl(job?.sourceUrl || "");
    if (board) {
      try {
        const data = await fetchPublicBoard(board, () => recordSourceRequest(db, board.provider));
        const published = data.proposals.find((p: any) => p.sourceUrl === job.sourceUrl);
        if (published) {
          liveContact = publishedContactEmail(published.description || "", published.sourceUrl);
          sourceCheck = "Public board refreshed. Review any published contact against the source.";
        } else sourceCheck = "Job was not found in the supported board response; review its source manually.";
      } catch { sourceCheck = "Public board could not be refreshed; saved evidence remains available."; }
    }
  }
  await db.transaction(async (tx) => {
    if (!(await owned(tx, t))) return;
    const context = t.result.context;
    const agent = (
      await tx.query("SELECT * FROM agents WHERE id=$1", [t.agent_id])
    ).rows[0];
    const job = (
      await tx.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [
        context.jobId,
      ])
    ).rows[0]?.data;
    if (!job || job.synthetic)
      throw new ProviderError(
        "configuration",
        "Job is missing or is not an operational record",
      );
    if (t.step === 0 && !t.parent_id) {
      checkTool(agent, "decompose");
      const research = randomUUID(),
        intake = randomUUID(), matching = randomUUID();
      for (const [id, title, a, dep] of [
        [
          research,
          "Review vacancy source and contact evidence",
          "discovery",
          null,
        ],
        [intake, "Find consented applications for this vacancy", "intake", research],
        [matching, "Compare documented candidate criteria", "matcher", intake],
      ]) {
        await tx.query(
          "INSERT INTO tasks(id,title,status,agent_id,parent_id,depends_on,created_by,result) VALUES($1,$2,'queued',$3,$4,$5,$6,$7)",
          [id, title, a, t.id, dep, t.created_by, JSON.stringify({ context })],
        );
      }
      await tx.query(
        "UPDATE tasks SET status='queued',step=1,attempts=0,agent_id='coordination',depends_on=$3,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
        [t.id, t.lease_token, matching],
      );
      await audit(
        tx,
        "coordinator",
        "task.decomposed",
        t.id,
        "Source review, candidate intake and local matching assigned with dependencies.",
      );
    } else if (t.parent_id) {
      checkTool(
        agent,
        t.agent_id === "discovery" ? "review_records" : t.agent_id === "intake" ? "read_application" : "suggest_match",
      );
      let result: any;
      if (t.agent_id === "discovery") {
        const published = typeof job.description === "string" && typeof job.sourceUrl === "string" && job.sourceUrl.startsWith("https://")
          ? publishedContactEmail(job.description, job.sourceUrl)
          : {};
        result = {
          context,
          summary:
            sourceCheck,
          jobId: context.jobId,
          sourceUrl: job.sourceUrl,
          contactEvidenceUrl: job.contactEvidenceUrl || null,
          contactVerification: job.contactVerification || "Missing evidence",
          publishedContactSuggestion: liveContact.contactEmail || published.contactEmail || null,
          publishedContactEvidence: liveContact.contactEvidenceUrl || published.contactEvidenceUrl || null,
          missingInformation: [
            ...(!job.contactEvidenceUrl ? ["Published contact evidence"] : []),
            ...(!job.vacancyConfirmed ? ["Vacancy confirmation"] : []),
            ...(!job.serviceAgreed ? ["Service agreement"] : []),
          ],
        };
      } else if (t.agent_id === "intake") {
        const applicants = (await tx.query("SELECT id FROM records WHERE kind='candidate' AND data->>'jobId'=$1 AND data->>'consent'='true' LIMIT 100", [context.jobId])).rows;
        result = { context, summary: applicants.length ? `${applicants.length} consented applications found for this vacancy.` : "No consented applications found for this vacancy.", applications: applicants.length, source: "Native applications and imported records", decision: "Recruiter review required" };
      } else {
        const candidates = job.vacancyConfirmed && job.serviceAgreed ? (
          await tx.query(
            "SELECT id,data FROM records WHERE kind='candidate' AND data->>'jobId'=$1 AND data->>'consent'='true' AND data->>'synthetic' IS DISTINCT FROM 'true' LIMIT 100",
            [context.jobId],
          )
        ).rows : [];
        // Counts only in task results: private resume quotations remain in authenticated match records.
        result = {
          context,
          summary: !job.vacancyConfirmed || !job.serviceAgreed
            ? "Matching waits until the vacancy and service agreement are confirmed."
            : candidates.length
            ? "Local evidence comparison completed. Recruiter review remains required."
            : "No applications linked to this vacancy. Candidate assessment awaits intake.",
          applications: candidates.length,
          method: "Local keyword evidence; no model call",
          decision: "Human review required",
        };
        for (const c of candidates) {
          const matchId = "match-" + t.id + "-" + c.id;
          await tx.query(
            "INSERT INTO records(id,kind,data) VALUES($1,'match',$2) ON CONFLICT(id) DO NOTHING",
            [
              matchId,
              JSON.stringify({
                jobId: context.jobId,
                candidateId: c.id,
                criteria: matchEvidence(
                  job.requirements || [],
                  c.data.experience || "",
                ),
                decision: "Human review required",
                method: "Local keyword evidence; no AI inference",
                synthetic: false,
              }),
            ],
          );
        }
      }
      await tx.query(
        "UPDATE tasks SET status='completed',tool_calls=tool_calls+1,result=$3,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
        [t.id, t.lease_token, JSON.stringify(result)],
      );
      await audit(
        tx,
        t.agent_id,
        "subtask.completed",
        t.id,
        "Record-based review complete; personal details excluded from history.",
      );
    } else if (t.step === 1) {
      checkTool(agent, "draft_communication");
      const channel = job.contactEvidenceUrl && job.contactEmail ? "email" : job.contactEvidenceUrl && job.contactProfileUrl ? "profile message" : job.contactEvidenceUrl && job.contactWhatsApp && job.contactPhone ? "WhatsApp" : job.contactEvidenceUrl && job.contactPhone ? "phone message" : "contact method needed";
      const draft = aiDraft?.result.draft ||
        (channel === "email" ? "Subject: Enquiry about your " + job.title + " vacancy\n\n" : "") +
        "Dear " + (job.contactEvidenceUrl && job.contactName ? job.contactName : "hiring team") + ",\n\nWe saw your " +
        job.title +
        " vacancy in " +
        job.location +
        " (" +
        job.sourceUrl +
        "). Could you confirm whether this vacancy is still open and whether you would consider Talentor’s recruitment service?\n\nWe would be pleased to discuss your hiring requirements and service terms.\n\nKind regards,\nTalentor Recruitment";
      const evidence = {
        jobId: context.jobId,
        channel,
        sourceUrl: job.sourceUrl,
        contactEvidenceUrl: job.contactEvidenceUrl || null,
        contactVerified: job.contactVerification === "Verified by recruiter",
        contactSnapshot: { email: job.contactEmail || "", profileUrl: job.contactProfileUrl || "", phone: job.contactPhone || "", whatsapp: job.contactWhatsApp === true, evidenceUrl: job.contactEvidenceUrl || "" },
        missingInformation: [
          ...(!job.contactEvidenceUrl ? ["Published contact evidence"] : []),
          ...(!job.contactEmail ? ["Recipient email"] : []),
        ],
      };
      await tx.query(
        "INSERT INTO approvals(id,task_id,kind,status,draft,evidence) VALUES($1,$2,'client_email_draft','pending',$3,$4) ON CONFLICT(task_id) DO NOTHING",
        [randomUUID(), t.id, draft, JSON.stringify(evidence)],
      );
      await tx.query(
        "UPDATE tasks SET status='waiting_for_approval',step=2,tool_calls=tool_calls+1,result=$3,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
        [
          t.id,
          t.lease_token,
          JSON.stringify({
            context,
            summary:
              "Template-based client enquiry prepared from the selected job. Review the source and recipient before approval.",
            draft,
            method: aiDraft ? `${ai!.name} public-job draft; recruiter review required` : "Backend template; no model call",
            channel,
          }),
        ],
      );
      await audit(
        tx,
        "coordination",
        "approval.requested",
        t.id,
        "Client enquiry draft requires human review; external delivery is disabled.",
      );
      if (aiDraft) await tx.query("UPDATE usage SET outcome='success',input_tokens=$2,output_tokens=$3 WHERE id=$1", [t.lease_token, aiDraft.inputTokens ?? null, aiDraft.outputTokens ?? null]);
    } else throw new ProviderError("invalid", "Unknown operational step");
  });
  return true;
}

async function mandateReview(db: Database, t: any) {
  await db.transaction(async (tx) => {
    if (!(await owned(tx, t))) return;
    const context = t.result.context,
      m = (
        await tx.query("SELECT * FROM search_mandates WHERE id=$1", [
          context.mandateId,
        ])
      ).rows[0];
    if (!m || ["completed", "cancelled"].includes(m.status))
      throw new ProviderError("configuration", "Mandate is missing or closed");
    const agent = (
      await tx.query("SELECT * FROM agents WHERE id=$1", [t.agent_id])
    ).rows[0];
    if (t.step === 0 && !t.parent_id) {
      checkTool(agent, "decompose");
      const research = randomUUID(),
        pipeline = randomUUID();
      for (const [id, title, a, dep] of [
        [
          research,
          "Review target-company research coverage",
          "discovery",
          null,
        ],
        [pipeline, "Review pipeline and assessment gaps", "intake", research],
      ])
        await tx.query(
          "INSERT INTO tasks(id,title,status,agent_id,parent_id,depends_on,created_by,mandate_id,result) VALUES($1,$2,'queued',$3,$4,$5,$6,$7,$8)",
          [
            id,
            title,
            a,
            t.id,
            dep,
            t.created_by,
            m.id,
            JSON.stringify({ context }),
          ],
        );
      await tx.query(
        "UPDATE tasks SET status='queued',step=1,attempts=0,agent_id='coordination',depends_on=$3,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
        [t.id, t.lease_token, pipeline],
      );
      await audit(
        tx,
        "coordinator",
        "mandate.task_decomposed",
        m.id,
        "Research and pipeline review subtasks assigned.",
      );
    } else if (t.parent_id) {
      checkTool(
        agent,
        t.agent_id === "discovery" ? "review_records" : "suggest_match",
      );
      const companies = (
        await tx.query(
          "SELECT disposition,research_status,count(*)::integer AS count FROM search_companies WHERE mandate_id=$1 GROUP BY disposition,research_status",
          [m.id],
        )
      ).rows;
      const stages = (
        await tx.query(
          "SELECT stage,count(*)::integer AS count FROM search_applications WHERE mandate_id=$1 GROUP BY stage",
          [m.id],
        )
      ).rows;
      const missing = (
        await tx.query(
          "SELECT count(*)::integer AS count FROM search_applications a WHERE a.mandate_id=$1 AND NOT EXISTS(SELECT 1 FROM search_assessments s WHERE s.application_id=a.id)",
          [m.id],
        )
      ).rows[0].count;
      const result = {
        context,
        summary:
          t.agent_id === "discovery"
            ? "Saved target research reviewed. Source authenticity and market completeness still require recruiter verification."
            : "Pipeline counts and missing assessments reviewed. No candidate selected or rejected.",
        coverage: companies,
        pipeline: stages,
        applicationsWithoutAssessments: missing,
      };
      await tx.query(
        "UPDATE tasks SET status='completed',result=$3,tool_calls=tool_calls+1,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
        [t.id, t.lease_token, JSON.stringify(result)],
      );
      await audit(
        tx,
        t.agent_id,
        "mandate.subtask_completed",
        m.id,
        "Local record review completed; no external research or model call.",
      );
    } else if (t.step === 1) {
      checkTool(agent, "draft_communication");
      const counts = (
        await tx.query(
          "SELECT stage,count(*)::integer AS count FROM search_applications WHERE mandate_id=$1 GROUP BY stage ORDER BY stage",
          [m.id],
        )
      ).rows;
      const draft =
        "Internal progress draft: " +
        m.title +
        "\n\nMandate status: " +
        m.status +
        "\nPipeline: " +
        (counts.map((r) => r.stage + ": " + r.count).join(", ") ||
          "No candidate applications yet.") +
        "\n\nRecruiter: verify target-market coverage, outstanding assessments and milestones before sharing a client report. This internal draft has not been published to clients.";
      await tx.query(
        "INSERT INTO approvals(id,task_id,kind,status,draft,evidence) VALUES($1,$2,'mandate_progress_draft','pending',$3,$4) ON CONFLICT(task_id) DO NOTHING",
        [
          randomUUID(),
          t.id,
          draft,
          JSON.stringify({
            mandateId: m.id,
            method: "Local record counts; no model call",
          }),
        ],
      );
      await tx.query(
        "UPDATE tasks SET status='waiting_for_approval',step=2,result=$3,tool_calls=tool_calls+1,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2",
        [
          t.id,
          t.lease_token,
          JSON.stringify({
            context,
            summary:
              "Internal mandate progress draft prepared for recruiter review.",
            draft,
          }),
        ],
      );
      await audit(
        tx,
        "coordination",
        "mandate.approval_requested",
        m.id,
        "Internal progress deliverable requires recruiter approval; no client publication or email.",
      );
    } else throw new ProviderError("invalid", "Unknown mandate review step");
  });
  return true;
}
