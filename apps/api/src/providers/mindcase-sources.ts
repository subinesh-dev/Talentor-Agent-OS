export const mindcaseSources=["linkedin","indeed","glassdoor","naukri","greenhouse","wellfound","internshala","upwork"] as const;
export function mindcaseRequest(source:string,p:{jobTitles:string;locations:string;maxResults:number;postedLimit:string},board=""){
 if(!(mindcaseSources as readonly string[]).includes(source))throw Error("Unsupported Mindcase job source");
 const count=p.maxResults;if(count<1||count>50)throw Error("Request between 1 and 50 jobs");
 const common={query:p.jobTitles,location:p.locations,maxResults:count};
 const params=source==="linkedin"?p:source==="indeed"?{keyword:p.jobTitles,location:p.locations,country:"SG",maxItems:count}:source==="glassdoor"?{...common,postedWithinDays:p.postedLimit==="week"?"7":"30"}:source==="wellfound"?common:source==="internshala"?{query:p.jobTitles,city:p.locations,maxResults:count}:source==="naukri"?{inputs:p.jobTitles,cities:[p.locations],maxResults:count,fetchDetails:true}:source==="upwork"?{inputs:p.jobTitles,location:["Singapore"],limit:count}: {boards:[board],locations:[p.locations],maxJobsPerBoard:count};
 if(source==="naukri"&&count<50)throw Error("Naukri requires at least 50 requested jobs; choose another source for smaller searches");
 if(source==="upwork"&&count<5)throw Error("Upwork requires at least 5 requested jobs");
 if(source==="greenhouse"&&!/^[a-z0-9_.-]{1,100}$/i.test(board))throw Error("Supply a Greenhouse employer board");
 return {endpoint:`https://api.mindcase.co/v1/data/${source}/${source==="naukri"?"job":"jobs"}/run`,params};
}
