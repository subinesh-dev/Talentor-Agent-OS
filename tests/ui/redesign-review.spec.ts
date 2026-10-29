import { test, expect } from "@playwright/test";
for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
  test(`redesign keeps existing screens usable at ${viewport.width}px`, async ({page}) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      let body: any = {records:[],tasks:[],agents:[{id:"coordinator",name:"Coordinator",role:"Recruitment planning",instructions:"Assign work",tools:["decompose"],max_calls:3,paused:false}],approvals:[],activity:[],usage:[],connections:{provider:"Local templates",sheets:{}},limits:{}};
      if (path === "/api/me") body = {id:"test",name:"Recruiter",role:"admin"};
      if (path === "/api/discovery/metrics") body = {days:Array.from({length:14},(_,i)=>({day:`2026-10-${String(i+1).padStart(2,"0")}`,jobs:i%4,requests:i < 3 ? null : i%5})),trackingSince:"2026-10-04T00:00:00Z",timezone:"UTC",counts:{discovered:12,pending:7,confirmed:3}};
      if (path === "/api/discovery") body = {monitor:{enabled:false,interval_minutes:15},workerOnline:false,sources:[],counts:[],proposals:[]};
      await route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
    });
    await page.goto("/");
    await expect(page.getByRole("heading",{name:"Your recruitment workspace"})).toBeVisible({timeout:10000});
    await expect(page.getByRole("heading",{name:"Jobs found"})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Job-source API requests"})).toBeVisible();
    await expect(page.getByText("Request tracking started",{exact:false})).toHaveCount(0);
    await expect(page.getByLabel("Job counts")).toContainText("Discovered jobs");
    await expect(page.getByLabel("Job counts")).toContainText("12");
    await expect(page.getByLabel("Job counts")).toContainText("Pending jobs");
    await expect(page.getByLabel("Job counts")).toContainText("7");
    await expect(page.getByLabel("Job counts")).toContainText("Confirmed jobs");
    await expect(page.getByLabel("Job counts")).toContainText("3");
    await expect(page.getByRole("heading",{name:"Recruitment tasks"})).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(2200);
    await expect(page.locator("header.topbar h1")).toHaveText("Your recruitment workspace");
    await expect(page.locator("header.topbar")).not.toContainText("Workspace /");
    if (viewport.width >= 800) {
      await page.getByRole("button",{name:"Collapse sidebar"}).click();
      await expect(page.getByRole("button",{name:"Expand sidebar"})).toBeVisible();
      await page.getByRole("button",{name:"Expand sidebar"}).click();
    }
    await page.screenshot({path:`test-results/redesign-${viewport.width}-dashboard.png`,fullPage:true,animations:"disabled"});
    if (viewport.width < 500) await page.getByRole("button",{name:"Open navigation"}).click();
    await page.getByRole("button",{name:"Job Discovery",exact:true}).click();
    await expect(page.locator("header.topbar h1")).toHaveText("Job Discovery");
    await expect(page.getByRole("combobox",{name:"Discovery scan interval"})).toBeVisible();
    await page.screenshot({path:`test-results/redesign-${viewport.width}-discovery.png`,fullPage:true,animations:"disabled"});
    await page.getByRole("button",{name:"Sources and controls"}).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button",{name:"Close sources"}).click();
    if (viewport.width < 500) await page.getByRole("button",{name:"Open navigation"}).click();
    await page.getByRole("button",{name:"Agents",exact:true}).click();
    await expect(page.getByRole("button",{name:"Start a run"})).toBeVisible();
    await page.screenshot({path:`test-results/redesign-${viewport.width}-agents.png`,fullPage:true,animations:"disabled"});
    await page.getByRole("button",{name:"Match",exact:true}).click();
    if (viewport.width < 500) await page.getByRole("button",{name:"Open navigation"}).click();
    await page.getByRole("button",{name:"Candidates",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Candidates",exact:true}).first()).toBeVisible();
    await page.screenshot({path:`test-results/redesign-${viewport.width}-candidates.png`,fullPage:true,animations:"disabled"});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  });
}
