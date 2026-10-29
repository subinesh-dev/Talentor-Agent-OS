import React, { useEffect, useState } from "react";
import { api } from "./api";
type Task={id:string;status:string;result?:{outcome?:string;summary?:string};error?:string};
type Finding={id:string;kind:string;value:string;person_name:string;contact_role:string;evidence_url:string;evidence_excerpt:string;review_status:string};
type Snapshot={tasks:Task[];findings:Finding[];workerOnline:boolean};
export function ContactResearchPanel({jobId}:{jobId:string}){
  const [state,setState]=useState<Snapshot|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [notes,setNotes]=useState<Record<string,string>>({});
  const refresh=()=>api("/jobs/"+encodeURIComponent(jobId)+"/contact-research").then(setState).catch((e:Error)=>setNotice(e.message));
  useEffect(()=>{void refresh();const t=setInterval(()=>void refresh(),10000);return()=>clearInterval(t)},[jobId]);
  const start=async()=>{
    setBusy(true);try{await api("/jobs/"+encodeURIComponent(jobId)+"/contact-research","POST",{});setNotice("Contact research queued. Results appear here after the browser worker runs.");await refresh()}catch(e){setNotice((e as Error).message)}finally{setBusy(false)}
  };
  const review=async(id:string,decision:"verified"|"rejected")=>{
    const note=(notes[id]||"").trim();
    if(note.length<10){setNotice("Please enter at least 10 characters explaining your decision.");return}
    setBusy(true);
    try{await api("/jobs/"+encodeURIComponent(jobId)+"/contact-research/"+encodeURIComponent(id)+"/review","POST",{decision,notes:note});setNotice("Review saved. Refresh the job record to see verified contact details.");await refresh()}catch(e){setNotice((e as Error).message)}finally{setBusy(false)}
  };
  return <section className="evidence-box" aria-label="Contact Research">
    <h3>AI Contact Research</h3>
    <p>Research public job and careers pages. All suggestions require recruiter verification; no outreach is sent.</p>
    <p className="muted">Browser worker: {state?.workerOnline?"Connected":"Not connected (run the persistent cloud or local research worker)"}</p>
    <button className="secondary" disabled={busy} onClick={start}>Find published HR contact</button>
    {notice&&<p role="status">{notice}</p>}
    {state?.tasks[0]&&<p>Latest research: <strong>{state.tasks[0].status}</strong> — {state.tasks[0].result?.summary||state.tasks[0].error||state.tasks[0].result?.outcome||"Awaiting worker"}</p>}
    {!state?.findings.length&&<p className="muted">No research suggestions saved.</p>}
    {state?.findings.map(f=><div className="evidence-box" key={f.id}>
      <strong>{f.kind}: {f.value}</strong> <span className="muted">({f.review_status})</span>
      {(f.person_name||f.contact_role)&&<p>{f.person_name} {f.contact_role}</p>}
      <p>{f.evidence_excerpt}</p>
      <a href={f.evidence_url} target="_blank" rel="noopener noreferrer">Check original evidence</a>
      {f.review_status==="unverified"&&<>
        <label>Verification notes (required)<textarea rows={2} maxLength={2000} value={notes[f.id]||""} onChange={e=>setNotes(p=>({...p,[f.id]:e.target.value}))}/></label>
        <div className="button-row"><button type="button" className="secondary" disabled={busy} onClick={()=>review(f.id,"verified")}>Verify and save</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>review(f.id,"rejected")}>Reject suggestion</button></div>
      </>}
    </div>)}
  </section>;
}
