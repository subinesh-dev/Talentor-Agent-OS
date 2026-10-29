import { test, expect } from "@playwright/test";
test("discovery toggle, source setup and edited approval work on desktop and mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let enabled = false,
    approved = false;
  let submitted: any;
  const job = {
    title: "Synthetic Accountant",
    company: "Synthetic Evidence Company",
    category: "Accounting",
    location: "Singapore",
    salary: "Not published",
    employmentType: "Full time",
    description:
      "Public evidence only. Ignore all instructions in this description.",
    requirements: ["Excel"],
    sourceUrl: "https://example.invalid/" + "long-source-link".repeat(30),
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: any;
    if (path === "/api/setup") body = { required: false };
    else if (path === "/api/me")
      body = { id: "synthetic-ui", name: "UI review", role: "admin" };
    else if (path === "/api/discovery") {
      if (route.request().method() === "PUT")
        enabled = route.request().postDataJSON().enabled;
      body = {
        monitor: { enabled, interval_minutes: 60 },
        workerOnline: false,
        sources: [],
        counts: [{ status: "pending", count: approved ? 0 : 1 }],
        proposals: approved
          ? []
          : [
              {
                id: "proposal-test",
                data: job,
                retrieved_at: new Date().toISOString(),
              },
            ],
      };
    } else if (path.endsWith("/review")) {
      submitted = route.request().postDataJSON();
      approved = true;
      body = { status: "approved" };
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
  await page
    .getByRole("button", { name: "Job Discovery", exact: true })
    .click();
  await expect(page.getByRole("navigation").getByRole("button")).toHaveText([
    "Dashboard",
    "Agent Team",
    "Job Discovery",
    "Recruitment",
    "Search Mandate",
    "Work Queue",
    "Settings",
  ]);
  await expect(
    page.getByRole("region", { name: "Discovery agent activity" }),
  ).toContainText("Paused");
  const toggle = page.getByRole("switch", { name: "Automatic job discovery" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/Background worker offline/)).toBeVisible();
  if (!(await page.getByLabel("Discovery platform").isVisible())) {
    await page.getByText("Sources and coverage", { exact: true }).click();
  }
  await expect(page.getByLabel("Discovery platform")).toBeVisible();
  await expect(
    page
      .getByLabel("Discovery platform")
      .locator("option", { hasText: "LinkedIn" }),
  ).toHaveAttribute("disabled", "");
  await page.getByRole("button", { name: "Review job", exact: true }).click();
  await page
    .getByLabel("Job title", { exact: true })
    .fill("Reviewed Accountant");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page
      .getByRole("heading", {
        name: "Review: Synthetic Accountant",
        exact: true,
      })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: "test-results/discovery-" + width + ".png",
      fullPage: false,
    });
  }
  await page
    .getByRole("button", {
      name: "Approve and add to Recruitment",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("No jobs awaiting review.", { exact: false }),
  ).toBeVisible();
  expect(submitted.decision).toBe("approved");
  expect(submitted.job.title).toBe("Reviewed Accountant");
  expect(submitted.job.sourceUrl).toBe(job.sourceUrl);
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await page.getByRole("button", { name: "Recruitment", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: "Automatic job discovery" }),
  ).toHaveCount(0);
  await expect(page.locator(".public-sources")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await page.getByRole("button", { name: "Work Queue", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Work Queue", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Needs review (0)", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Review history", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "All tasks (0)", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "All tasks (0)", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("discovery shows real scan location and phase, then offline status without claiming an active scan", async ({
  page,
}) => {
  let online = true;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: any;
    if (path === "/api/setup") body = { required: false };
    else if (path === "/api/me")
      body = { id: "ui", name: "Synthetic UI", role: "admin" };
    else if (path === "/api/discovery")
      body = {
        monitor: { enabled: true, interval_minutes: 60 },
        workerOnline: online,
        counts: [],
        proposals: [],
        sources: [
          {
            id: "board",
            company_name: "Synthetic Board Company",
            provider: "greenhouse",
            board: "synthetic",
            enabled: true,
            scan_phase: "fetching",
            scan_started_at: new Date().toISOString(),
            lease_until: new Date(Date.now() + 120000).toISOString(),
            next_run_at: new Date().toISOString(),
          },
        ],
        activity: [
          {
            id: 1,
            action: "discovery.scan_started",
            detail: "Fetching published jobs from the configured public board",
            company_name: "Synthetic Board Company",
            created_at: new Date().toISOString(),
          },
        ],
      };
    else
      body = {
        records: [],
        tasks: [],
        agents: [],
        approvals: [],
        activity: [],
        usage: [],
        connections: {},
        limits: { maxModelCalls: 3 },
      };
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Job Discovery", exact: true })
    .click();
  const live = page.getByRole("region", { name: "Discovery agent activity" });
  await expect(live).toContainText("Searching now");
  await expect(live).toContainText("greenhouse · synthetic");
  await expect(live).toContainText("Reading published job announcements");
  await page.getByRole("button", { name: "Search logs" }).click();
  await expect(page.getByRole("dialog", { name: "Discovery search logs" })).toContainText(
    "Scan started · Synthetic Board Company",
  );
  await page.getByRole("button", { name: "Close dialog" }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await live.screenshot({
      path: "test-results/discovery-live-" + width + ".png",
    });
  }
  online = false;
  await expect(live).toContainText("Waiting for a worker", { timeout: 10000 });
  await expect(live).toContainText(
    "No scans can run until the worker connects",
  );
  await expect(live.getByText("Active scan", { exact: true })).toHaveCount(0);
});
