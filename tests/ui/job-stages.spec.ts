import {test,expect} from '@playwright/test';
test.use({channel:'chrome',baseURL:'http://127.0.0.1:5173'});
for(const width of [1440,390])test(`discovered jobs filters and verification separation at ${width}`,async({page})=>{
 await page.setViewportSize({width,height:960});const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 let moved=false;
 const job={id:'synthetic-record',kind:'record',provider:'mindcase',data:{title:'Synthetic Accountant',company:'Example Employer',location:'Singapore',sourceUrl:'https://example.com/job',contactEmail:'hr@example.com'},retrieved_at:'2026-11-13T00:00:00Z'};
 await page.route('**/api/**',async route=>{
  const u=new URL(route.request().url()),p=u.pathname;let body:any={records:[],tasks:[],agents:[],approvals:[],activity:[],usage:[],connections:{sheets:{}},limits:{}};
  if(p==='/api/me')body={id:'synthetic',name:'Recruiter',role:'admin'};
  else if(p==='/api/setup')body={required:false};
  else if(p==='/api/discovery/metrics')body={days:[],counts:{discovered:1,pending:0,confirmed:0}};
  else if(p==='/api/discovery')body={monitor:{enabled:false},sources:[],counts:[],proposals:[]};
  else if(p.endsWith('/verification')){moved=true;body={stage:'verification'};}
  else if(p==='/api/discovery/jobs'){
   const show=u.searchParams.get('stage')===(moved?'verification':'discovered') && u.searchParams.get('contact')!=='missing';
   body={jobs:show?[job]:[],total:show?1:0,page:1,pageSize:25,companies:['Example Employer'],providers:['mindcase']};
  }
  await route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
 });
 await page.goto('/');await expect(page.getByRole('heading',{name:'Your recruitment workspace'})).toBeVisible({timeout:15000});
 const nav=async(name:string)=>{if(width<500)await page.getByRole('button',{name:'Open navigation'}).click();await page.getByRole('button',{name,exact:true}).click()};
 await nav('Discovered jobs');await expect(page.getByText('Synthetic Accountant',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Review job',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Filters',exact:true}).click();await page.getByLabel('Company',{exact:true}).selectOption('Example Employer');await page.getByLabel('Recruiter details',{exact:true}).selectOption('missing');await expect(page.getByText('No jobs in this view.',{exact:false})).toBeVisible();
 await page.getByLabel('Recruiter details',{exact:true}).selectOption('email');await expect(page.getByText('Synthetic Accountant',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();await page.screenshot({path:`test-results/job-filters-${width}.png`,fullPage:true});
 await page.getByRole('button',{name:'Move to verification',exact:true}).click();await expect(page.getByText('Synthetic Accountant',{exact:true})).toHaveCount(0);
 await nav('In verification');await expect(page.getByRole('button',{name:'Verify & Chat',exact:true})).toBeVisible();await page.getByRole('button',{name:'Verify & Chat',exact:true}).click();await expect(page.getByText('Local verification helper',{exact:false})).toBeVisible();
 expect(errors).toEqual([]);
});
