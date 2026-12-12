import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { analyzeCsv, analyzeTable, parseCsv } from "../src/index";

const fixture = await readFile(new URL("../examples/screen_club_survey.csv", import.meta.url), "utf8");
const screenshots = fileURLToPath(new URL("../screenshots/", import.meta.url));
const visibleCsv = ",A,B,Total\nOne,2,3,5\nTwo,4,5,9\nTotal,6,8,14\n";

async function snapshot(page: Page, name: string) {
  await expect(page).toHaveTitle("Sumback");
  const productName = page.locator("#product-name");
  await expect(productName).toBeVisible();
  await expect(productName).toHaveText("Sumback");
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ path: `${screenshots}${name}.png`, animations: "disabled" });
}

async function reportDownload(page: Page, button = page.getByRole("group", { name: "Table actions" })
  .getByRole("button", { name: "Export JSON" })) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button.click(),
  ]);
  expect(download.suggestedFilename()).toBe("sumback-report.json");
  return JSON.parse(await readFile((await download.path())!, "utf8"));
}

test("checks the example, applies the real fix offline, and exports the core report", async ({ page, context, baseURL }) => {
  const outOfScopeRequests: string[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && !url.href.startsWith(baseURL!)) outOfScopeRequests.push(url.href);
  });
  const initial = analyzeCsv(fixture);
  await page.goto("./");
  await expect(page).toHaveURL(baseURL!);
  await expect(page.getByText("Exactly 2", { exact: true })).toBeVisible();
  await expect(page.getByText("17 − 6 − 4 − 5 = 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "<3 Recoverable Grade 6 / Yes", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("list", { name: "Cells to hide" }).getByRole("listitem"))
    .toHaveText(initial.suggestedExtraCells.map(({ label }) => label));
  await snapshot(page, "01-example-exact");
  expect(await reportDownload(page)).toEqual(initial);

  await page.getByRole("button", { name: "<3 Recoverable Grade 6 / Yes", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Exactly 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "<3 Narrow range Grade 9 / Skip", exact: true }).click();
  await expect(page.getByText("Between 1 and 2", { exact: true })).toBeVisible();
  await expect(page.getByText("(16–17) − 5 − 4 − 6 = 1–2", { exact: true })).toBeVisible();
  await snapshot(page, "02-example-narrow");

  await context.setOffline(true);
  await page.getByRole("button", { name: "Apply fix and re-check" }).click();
  const ready = page.getByRole("region", { name: "No hidden value can be worked out — ready to publish" });
  await expect(ready.getByRole("heading")).toBeVisible();
  await expect(page.getByRole("button", { name: /Recoverable|Narrow range/ })).toHaveCount(0);
  const table = parseCsv(fixture);
  for (const { row, col } of initial.suggestedExtraCells) table.cells[row][col] = { marker: "x", upperBound: null };
  expect(await reportDownload(page, ready.getByRole("button", { name: "Export JSON" }))).toEqual(analyzeTable(table));
  await page.mouse.move(0, 0);
  await snapshot(page, "03-example-rechecked");
  expect(outOfScopeRequests).toEqual([]);

  await page.getByRole("button", { name: "Load example" }).click();
  await expect(page.getByText("Exactly 2", { exact: true })).toBeVisible();
});

test("pastes CSV, keeps invalid input editable, and marks and restores counts with the keyboard", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByText("Exactly 2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Paste CSV" }).click();
  const dialog = page.getByRole("dialog", { name: "Paste CSV" });
  await expect(dialog.getByLabel("CSV text")).toBeFocused();
  await dialog.getByLabel("CSV text").fill("invalid");
  await dialog.getByRole("button", { name: "Check table" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Expected a CSV header");
  await dialog.getByLabel("CSV text").fill(visibleCsv);
  await expect(dialog).toBeVisible();
  await snapshot(page, "04-paste-csv");
  await dialog.getByRole("button", { name: "Check table" }).click();
  await expect(page.getByRole("heading", { name: "Pasted table" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Paste CSV" })).toBeFocused();

  await page.getByRole("button", { name: "Mark hidden" }).press("Enter");
  await expect(page.getByRole("button", { name: "Mark hidden" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "2 One / A", exact: true }).press("Space");
  await expect(page.getByText("Exactly 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "x Recoverable One / A", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "2 One / A", exact: true })).toBeVisible();
  expect((await reportDownload(page)).hiddenCells).toEqual([]);
});

test("explains the suggested suppression and keeps the panel action in place", async ({ page }) => {
  await page.goto("./");
  const panel = page.getByRole("complementary");
  const suggestion = panel.getByRole("region", { name: "Suggested fix" });
  const sentence = suggestion.getByText("Also hide 6 cells so no hidden value can be worked out.", { exact: true });
  const apply = suggestion.getByRole("button", { name: "Apply fix and re-check" });
  const list = suggestion.getByRole("list", { name: "Cells to hide" });
  await expect(sentence).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(6);
  const sentenceBox = (await sentence.boundingBox())!;
  const listBox = (await list.boundingBox())!;
  const buttonBox = (await apply.boundingBox())!;
  const panelBox = await panel.boundingBox();
  expect(buttonBox.y).toBeGreaterThanOrEqual(sentenceBox.y + sentenceBox.height);
  expect(buttonBox.y - (sentenceBox.y + sentenceBox.height)).toBeLessThan(32);
  expect(listBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);

  await page.getByRole("button", { name: "<3 Narrow range Grade 9 / Skip", exact: true }).click();
  await expect(panel.getByText("Between 1 and 2", { exact: true })).toBeVisible();
  expect(await panel.boundingBox()).toEqual(panelBox);
  expect(await apply.boundingBox()).toEqual(buttonBox);

  await page.getByRole("button", { name: "4 Grade 6 / Maybe", exact: true }).click();
  await expect(panel.getByText(/This count is visible/)).toBeVisible();
  expect(await panel.boundingBox()).toEqual(panelBox);
  expect(await apply.boundingBox()).toEqual(buttonBox);

  await apply.press("Enter");
  const ready = panel.getByRole("region", { name: "No hidden value can be worked out — ready to publish" });
  await expect(ready.getByRole("heading")).toBeFocused();
  expect(await ready.getByRole("heading").evaluate((heading) => {
    const summary = heading.parentElement!;
    return summary.scrollHeight <= summary.clientHeight;
  })).toBe(true);
  await expect(apply).toHaveCount(0);
  expect(await panel.boundingBox()).toEqual(panelBox);
  const exportReport = ready.getByRole("button", { name: "Export JSON" });
  expect(await exportReport.boundingBox()).toEqual(buttonBox);
  await page.keyboard.press("Tab");
  await expect(exportReport).toBeFocused();
});

test("keeps the example table at its normal size while marking a count hidden", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByText("Exactly 2", { exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Club survey: grade x answer" });
  const rows = table.getByRole("row");
  const rowHeights = () => rows.evaluateAll((elements) => elements.map((row) => row.getBoundingClientRect().height));
  const initialSize = await table.boundingBox();
  const initialHeights = await rowHeights();
  const mark = page.getByRole("button", { name: "Mark hidden" });
  await mark.click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#table-note")).toHaveText("Select a cell to hide or restore its count.");
  expect(await table.boundingBox()).toEqual(initialSize);

  await page.getByRole("button", { name: "6 Grade 7 / Yes", exact: true }).press("Space");
  const marked = page.getByRole("button", { name: "x Recoverable Grade 7 / Yes", exact: true });
  await expect(marked).toBeFocused();
  await expect(table.getByRole("columnheader", { name: "Total" })).toBeVisible();
  expect(await table.boundingBox()).toEqual(initialSize);
  expect(await rowHeights()).toEqual(initialHeights);
  await page.mouse.move(0, 0);
  await snapshot(page, "05-mark-hidden");
});

test("keeps the in-cell risk labels visible and at least 12 px on desktop and mobile", async ({ page }) => {
  await page.goto("./");
  const cells = [
    page.getByRole("button", { name: "<3 Recoverable Grade 6 / Yes", exact: true }),
    page.getByRole("button", { name: "<3 Narrow range Grade 9 / Skip", exact: true }),
  ];
  for (const viewport of [{ width: 1600, height: 1000 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    for (const cell of cells) {
      const label = cell.getByText(/^(Recoverable|Narrow range)$/);
      await label.scrollIntoViewIfNeeded();
      await expect(label).toBeInViewport({ ratio: 1 });
      expect(await label.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(12);
    }
  }
});

test("uploads a local CSV and explains when extra suppression cannot fix a result", async ({ page }) => {
  const csv = ",Yes,Total\nClub,<2,1\n";
  await page.goto("./");
  await expect(page.getByText("Exactly 2", { exact: true })).toBeVisible();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"), page.getByRole("button", { name: "Upload CSV" }).click(),
  ]);
  await chooser.setFiles({ name: "survey.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByRole("heading", { name: "survey.csv" })).toBeVisible();
  await expect(page.getByText("Exactly 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No fix by hiding more cells" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply fix and re-check" })).toHaveCount(0);
  expect(await reportDownload(page)).toEqual(analyzeCsv(csv));
});

test("passes automated WCAG AA checks and keeps controls within a narrow viewport", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByText("Exactly 2", { exact: true })).toBeVisible();
  const audit = () => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect((await audit()).violations).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole("button", { name: "Paste CSV" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect((await audit()).violations).toEqual([]);
});
