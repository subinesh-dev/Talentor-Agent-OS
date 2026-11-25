import {test,expect} from '@playwright/test';
test.use({channel:'chrome'});
for(const width of [1440,390])test(`discovery chat builds requests and restores history at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:960});const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 let posted:any=null,run:any=null,reads=0;
 const id='71712746-0359-4493-baad-e37839445424';
 await page.route('**/api/**',async route=>{
  const p=new URL(route.request().url()).pathname;
  let body:any={records:[],tasks:[],agents:[],approvals:[],activity:[],usage:[],connections:{sheets:{}},limits:{}};
  if(p==='/api/me')body={id:'synthetic',name:'Recruiter',role:'admin'};
  else if(p==='/api/setup')body={required:false};
  else if(p==='/api/discovery/metrics')body={days:[],counts:{discovered:0,pending:0,confirmed:0},trackingSince:'2026-11-13T00:00:00Z'};
  else if(p==='/api/discovery/chat'&&route.request().method()==='POST'){
   posted=route.request().postDataJSON();run={id,message:posted.message,status:'running',created_at:'2026-11-13T12:00:00Z',reply:'Searching for up to 10 accounting jobs in Singapore using Mindcase.',plan:{searches:[{provider:'mindcase',maxJobs:10,keyword:'accounting',location:'Singapore'}]}};body={id};
  }else if(p==='/api/discovery/chat'){
   if(run&&++reads>1)run={...run,status:'completed',reply:'8 new jobs saved to Discovered jobs for review. 2 duplicates skipped.'};
   body={runs:run?[run]:[],capabilities:[{provider:'mindcase',name:'Mindcase',ready:true}],gemini:{configured:true,model:'synthetic-test-model'}};
  }else if(p.endsWith('/events'))body={events:[
   {id:'1',provider:'gemini',kind:'request',created_at:'2026-11-13T12:00:00Z',payload:{method:'POST',body:{message:'Find 10 accounting jobs in Singapore'}}},
   {id:'2',provider:'gemini',kind:'plan',created_at:'2026-11-13T12:00:01Z',payload:{searches:run?.plan.searches}},
   {id:'3',provider:'mindcase',kind:'request',created_at:'2026-11-13T12:00:02Z',payload:{method:'POST',url:'https://api.mindcase.co/v1/data/linkedin/jobs/run',body:{params:{jobTitles:'accounting',locations:'Singapore',maxResults:10}}}},
   {id:'4',provider:'mindcase',kind:'response',created_at:'2026-11-13T12:00:05Z',payload:{httpStatus:200,previewOnly:true,preview:{status:'completed',row_count:10,data:[{jobTitle:'Synthetic Accountant',companyName:'Synthetic Employer'}]}}},
  ]};
  await route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
 });
 await page.goto('/');await expect(page.getByRole('heading',{name:'Your recruitment workspace'})).toBeVisible({timeout:15000});
 if(width<500)await page.getByRole('button',{name:'Open navigation'}).click();
 await page.getByRole('button',{name:'Discover',exact:true}).click();
 await page.getByRole('button',{name:/^Chat Describe/}).click();
 await expect(page.getByRole('textbox',{name:'Describe the jobs to search for'})).toBeVisible();
 await expect(page.getByRole('combobox')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Sources and controls'})).toHaveCount(0);
 await page.getByRole('textbox',{name:'Describe the jobs to search for'}).fill('Find 10 accounting jobs in Singapore');
 await page.getByRole('textbox',{name:'Describe the jobs to search for'}).press('Enter');
 await expect.poll(()=>posted?.message).toBe('Find 10 accounting jobs in Singapore');
 expect(posted.clientKey).toMatch(/^[\w-]{36}$/);
 await expect(page.getByRole('region',{name:'Mindcase API console'})).toContainText('maxResults');
 await expect(page.getByRole('region',{name:'Mindcase API console'})).toContainText('Synthetic Accountant');
 await expect(page.getByText('8 new jobs saved to Discovered jobs for review. 2 duplicates skipped.',{exact:true})).toBeVisible({timeout:10000});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.screenshot({path:`test-results/discovery-chat-${width}.png`,fullPage:true,animations:'disabled'});
 await page.reload();await expect(page.getByRole('heading',{name:'Your recruitment workspace'})).toBeVisible({timeout:15000});
 if(width<500)await page.getByRole('button',{name:'Open navigation'}).click();
 await page.getByRole('button',{name:'Discover',exact:true}).click();
 await page.getByRole('button',{name:/^Chat Describe/}).click();
 await expect(page.getByText('8 new jobs saved to Discovered jobs for review. 2 duplicates skipped.',{exact:true})).toBeVisible({timeout:15000});
 expect(errors).toEqual([]);
});
