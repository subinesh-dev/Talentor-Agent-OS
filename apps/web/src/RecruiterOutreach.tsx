import { devFeatures } from "./dev-features";
import {useEffect,useState} from "react";
type DraftRevision = { revision: number; created_at: string; data: { subject: string; text: string; status: "Draft" | "Ready for review" | "Approved" | "Sent" } };
type Props={job:any;medium:"email"|"chat";api:(path:string,method?:string,body?:unknown)=>Promise<any>;onConfirm:()=>Promise<void>};
export function RecruiterOutreach({job,medium,api,onConfirm}:Props){
 const d=job.data;
 const [subject,setSubject]=useState(`Recruitment support for ${d.title}`);
 const [text,setText]=useState(devFeatures ? "" : `Hello,\n\nI’m contacting you from Talentor regarding the ${d.title} vacancy advertised by ${d.company}. Could you confirm whether the position is still open and whether you would be open to recruitment support?\n\nWe would welcome a conversation about the requirements, your hiring process and the terms for working together before presenting candidates.\n\nThank you,\nTalentor`);
 const [instruction,setInstruction]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [loading,setLoading]=useState(devFeatures);
 const [attempt,setAttempt]=useState(0);
 const jobPath = "/discovery/jobs/" + encodeURIComponent(job.id);
 const draftsPath = jobPath + "/outreach-drafts/" + medium;
 useEffect(()=>{
  if(!devFeatures)return;
  let active=true;
  void (async () => {
   const saved = await api(draftsPath).catch(() => null);
   if (!active) return;
   const current: DraftRevision | undefined = saved?.revisions?.[0];
   if (current) {
     setSubject(current.data.subject);
     setText(current.data.text);
     setError("");
     return;
   }
   const result = await api(jobPath + "/outreach-draft");
   if(!active)return;
   setSubject(result.subject);setText(result[medium]);setError("");
  })().catch((reason:Error)=>{if(active)setError(reason.message);})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[api,jobPath,draftsPath,medium,attempt]);
 async function revise(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");try{const result=await api(`/discovery/jobs/${job.id}/outreach-rewrite`,"POST",{medium,text,instruction});setText(result.text);setInstruction("");}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function open(){setError("");try{await navigator.clipboard.writeText(medium==="email"?`Subject: ${subject}\n\n${text}`:text);let url:string;if(medium==="email"){url=`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(d.contactEmail)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;}else{const target=new URL(d.contactProfileUrl);if(target.protocol!=="https:"||target.username||target.password)throw Error("Invalid recruiter profile URL");url=target.href;}const link=document.createElement("a");link.href=url;link.target="_blank";link.rel="noopener noreferrer";link.click();setNotice("Draft copied. Review it in the opened app before sending.");}catch{setError("Could not copy or open the app. Copy the draft manually and open Gmail or the saved profile.");}}
 return <section className="recruiter-outreach" aria-label={medium==="email"?"Recruiter email draft":"Recruiter message draft"}><h3>{medium==="email"?"Email draft":"Message draft"}</h3>{medium==="email"&&<p><strong>To:</strong> {d.contactEmail}<br/><strong>Subject:</strong> {subject}</p>}{loading&&<p role="status">Preparing draft…</p>}{!loading&&!text&&error&&<button type="button" className="secondary" onClick={()=>{setLoading(true);setError("");setAttempt(n=>n+1);}}>Retry draft</button>}<textarea aria-label="Draft" disabled={loading} rows={8} value={text} onChange={e=>setText(e.target.value)} /><form onSubmit={revise} className="outreach-revision"><label className="sr-only" htmlFor={`outreach-${job.id}`}>Changes for the drafting agent</label><input id={`outreach-${job.id}`} maxLength={800} value={instruction} onChange={e=>setInstruction(e.target.value)} placeholder="Ask the drafting agent to shorten it, change the tone, or add a question…"/><button type="submit" className="secondary" disabled={loading||busy||!text.trim()||!instruction.trim()}>{busy?"Revising…":"Revise draft"}</button></form>{error&&<p className="error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}<div className="outreach-actions"><button type="button" className="secondary" disabled={loading||!text.trim()} onClick={()=>void open()}>{medium==="email"?"Copy & open Gmail":"Copy & open recruiter profile"}</button><button type="button" className="primary" disabled={busy} onClick={()=>{setBusy(true);void onConfirm().catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Confirm job</button></div></section>;
}
