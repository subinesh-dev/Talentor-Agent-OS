import { test, expect } from "@playwright/test";

for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
  test(`loading landing returns to the workspace at ${viewport.width}px`, async ({page}) => {
    await page.setViewportSize(viewport);
    let release!: () => void;
    const blocked = new Promise<void>(resolve => {release = resolve;});
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/guest-session") await blocked;
      let body:any = {records:[],tasks:[],agents:[],approvals:[],activity:[],usage:[],connections:{provider:"Local templates",sheets:{}},limits:{}};
      if (path === "/api/me") body = {id:"test",name:"Recruiter",role:"admin"};
      if (path === "/api/discovery/metrics") body = {days:Array.from({length:14},(_,i)=>({day:`2026-10-${String(i+1).padStart(2,"0")}`,jobs:0,requests:0})),trackingSince:"2026-10-01T00:00:00Z",timezone:"UTC",counts:{discovered:0,pending:0,confirmed:0}};
      await route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
    });
    const started = Date.now();
    await page.goto("/");
    await expect(page.getByRole("status")).toContainText("Opening your workspace");
    await expect(page.getByRole("heading",{name:"Recruitment, working together."})).toBeVisible();
    await page.locator(".landing-robot canvas").waitFor({state:"visible",timeout:8000}).catch(() => {});
    await page.waitForTimeout(1500);
    await page.screenshot({path:`test-results/loading-${viewport.width}.png`,animations:"disabled"});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    release();
    await expect(page.getByRole("heading",{name:"Your recruitment workspace"})).toBeVisible({timeout:10000});
    expect(Date.now() - started).toBeGreaterThanOrEqual(5000);
  });
}

test("loading landing shows a retry action if the connection fails", async ({page}) => {
  let attempts=0;
  await page.route("**/api/**", async route => {
    const path=new URL(route.request().url()).pathname;
    if(path === "/api/guest-session" && ++attempts === 1) return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Connection unavailable"})});
    let body:any={records:[],tasks:[],agents:[],approvals:[],activity:[],usage:[],connections:{provider:"Local templates",sheets:{}},limits:{}};
    if(path === "/api/me") body={id:"test",name:"Recruiter",role:"admin"};
    if(path === "/api/discovery/metrics") body={days:[],trackingSince:"2026-10-01T00:00:00Z",timezone:"UTC",counts:{discovered:0,pending:0,confirmed:0}};
    await route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Connection unavailable");
  await page.getByRole("button",{name:"Retry connection"}).click();
  await expect(page.getByRole("heading",{name:"Your recruitment workspace"})).toBeVisible({timeout:10000});
});

test("the landing page stays for five seconds and waits for dashboard data", async ({page}) => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => {release = resolve;});
  await page.route("**/api/**", async route => {
    const path=new URL(route.request().url()).pathname;
    let body:any={records:[],tasks:[],agents:[],approvals:[],activity:[],usage:[],connections:{provider:"Local templates",sheets:{}},limits:{}};
    if(path === "/api/me") body={id:"test",name:"Recruiter",role:"admin"};
    if(path === "/api/discovery/metrics") {
      await blocked;
      body={days:[],trackingSince:"2026-10-01T00:00:00Z",timezone:"UTC",counts:{discovered:0,pending:0,confirmed:0}};
    }
    await route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
  });
  const started=Date.now();
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText("Opening your workspace");
  await page.waitForTimeout(5200);
  await expect(page.getByRole("heading",{name:"Recruitment, working together."})).toBeVisible();
  release();
  await expect(page.getByRole("heading",{name:"Your recruitment workspace"})).toBeVisible({timeout:10000});
  expect(Date.now()-started).toBeGreaterThanOrEqual(5000);
  await expect(page.getByRole("heading",{name:"Jobs found"})).toBeVisible();
});
