import { expect, test } from "@playwright/test";

test("sample-year journey: setup → generate → story → hub → export", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Your work/ })).toBeVisible();
  await page.screenshot({
    path: `e2e/screenshots/${info.project.name}-01-landing.png`,
    fullPage: false,
  });

  await page.getByRole("link", { name: "Try it with a sample year" }).click();
  await expect(
    page.getByRole("heading", { name: "Explore a sample year" }),
  ).toBeVisible();
  await page.screenshot({
    path: `e2e/screenshots/${info.project.name}-02-setup.png`,
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Generate the sample Wrapped" })
    .click();

  await page.waitForURL(/#\/wrapped\//, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({
    path: `e2e/screenshots/${info.project.name}-03-story-intro.png`,
  });
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(900);
  }
  await page.screenshot({
    path: `e2e/screenshots/${info.project.name}-04-story-scene5.png`,
  });
  await page.keyboard.press("Escape");

  await page.waitForURL(/#\/report\//);
  await expect(
    page.getByRole("link", { name: "Play my Wrapped" }),
  ).toBeVisible();
  await expect(page.locator(".item").first()).toBeVisible();
  await page.screenshot({
    path: `e2e/screenshots/${info.project.name}-05-hub.png`,
    fullPage: true,
  });

  await page.getByRole("tab", { name: "Sources and definitions" }).click();
  await expect(
    page.getByRole("heading", { name: "How every number was counted" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Share highlights" }).click();
  await expect(
    page.getByRole("heading", { name: "Share your highlights" }),
  ).toBeVisible();

  // Posting: a caption and a picture built from the chosen scenes, and a button per destination.
  await expect(page.getByRole("heading", { name: "Post them" })).toBeVisible();
  await expect(page.getByLabel("Caption (edit it freely)")).toHaveValue(
    /^My .+ at work, wrapped/,
  );
  await expect(page.getByAltText(/Preview of the picture/)).toBeVisible();
  for (const name of ["Teams channel or chat", "Viva Engage", "LinkedIn"])
    await expect(page.getByRole("button", { name })).toBeVisible();
  // The Teams button opens Microsoft's own share dialog with this site's address, and nothing else.
  await page
    .context()
    .route(/teams\.microsoft\.com/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<title>stub</title>",
      }),
    );
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Teams channel or chat" }).click();
  const teams = new URL((await popup).url());
  expect(teams.origin + teams.pathname).toBe(
    "https://teams.microsoft.com/share",
  );
  expect(teams.searchParams.get("href")).toBe(new URL(page.url()).origin);
  await expect(page.getByRole("status")).toContainText(/copied|wouldn't copy/);
  const picture = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download picture" }).click();
  expect((await picture).suggestedFilename()).toMatch(/^WorkWrapped-.+\.png$/);
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: /Download \d+ scenes? as HTML/ })
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/WorkWrapped-.*\.html/);

  expect(errors, errors.join("\n")).toEqual([]);
});
