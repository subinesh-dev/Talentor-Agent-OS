import { test, expect } from "@playwright/test";
test("Recruitment sources, settings collapse and glass layouts work at desktop and mobile widths", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let received: any;
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    let body: any;
    if (p === "/api/setup") body = { required: false };
    else if (p === "/api/me")
      body = {
        id: "synthetic-review",
        name: "Synthetic UI test",
        role: "admin",
      };
    else if (p === "/api/sources/import") {
      received = route.request().postDataJSON();
      body = {
        imported: 1,
        duplicates: 0,
        skipped: 2,
        invalid: 0,
        examined: 3,
      };
    } else
      body = {
        records: [],
        tasks: [],
        agents: [],
        approvals: [],
        activity: [],
        usage: [],
        connections: {
          sheets: {
            configured: false,
            url: "https://docs.google.com",
            lastImport: null,
          },
        },
        limits: { maxModelCalls: 3 },
      };
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Usage", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Job Discovery", exact: true })
    .click();
  await page.locator(".public-sources summary").click();
  await page.getByLabel("Job source", { exact: true }).selectOption("ashby");
  await page
    .getByLabel("Employer board identifier", { exact: true })
    .fill("example");
  await page
    .getByLabel("Posting company name", { exact: true })
    .fill("Synthetic Company");
  await page
    .getByRole("button", { name: "Import Singapore vacancies", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("1 imported");
  expect(received).toEqual({
    provider: "ashby",
    board: "example",
    companyName: "Synthetic Company",
  });
  await page.getByRole("button", { name: "Recruitment", exact: true }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("heading", { name: "Recruitment records", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `test-results/recruitment-${width}.png`,
      fullPage: true,
    });
  }
  await page
    .getByRole("heading", { name: "Recruitment records", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: "test-results/recruitment-mobile-records.png",
  });
  expect(errors).toEqual([]);
});
test("missing backend response shows a readable error instead of a JSON parsing failure", async ({
  page,
}) => {
  await page.route("**/api/setup", (r) =>
    r.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Backend connection is not configured." }),
    }),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "Backend connection is not configured.",
  );
  await expect(
    page.getByRole("button", { name: "Retry connection" }),
  ).toBeVisible();
  await page.route("**/api/setup", (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<html>SPA fallback</html>",
    }),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText(
    "API returned an empty or invalid response",
  );
});
