import { test, expect } from "@playwright/test";

for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
  test(`agent controller opens real run details at ${viewport.width}px`, async ({page}) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      const body = path === "/api/me" ? {id:"test", name:"Test recruiter", role:"admin"} : {
        records: [], agents: [{id:"coordinator", name:"Coordinator", role:"Planning", tools:["decompose"], max_calls:3, paused:false}],
        tasks: [{id:"run-1",title:"Review vacancy",status:"waiting_for_approval",agent_id:"coordinator",result:{summary:"Draft ready"},model_calls:0,attempts:1}],
        approvals: [], activity: [], usage: [], connections:{provider:"Local templates",sheets:{}}, limits:{}
      };
      await route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
    });
    await page.goto("/");
    if (viewport.width < 500) {
      const menu = page.getByRole("button", {name:/open navigation/i});
      await menu.click();
    }
    await page.getByRole("button", {name:"Agents", exact:true}).click();
    await expect(page.getByRole("button", {name:"Start a run"})).toBeVisible();
    await page.getByRole("button", {name:/Review vacancy/}).click();
    await expect(page.getByText("Draft ready").last()).toBeVisible();
    await expect(page.getByRole("button", {name:"Review draft", exact:true})).toBeVisible();
  });
}
