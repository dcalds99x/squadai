/**
 * The main journey, as a new person lives it: sign up, turn on demo mode, ask
 * a team for something in their own words, approve the delivery, then give an
 * agent a tool that asks first and allow it from "Waiting on you". Along the
 * way: a refusal that points to the right team, and a checkpoint.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

let page: Page;
const email = `e2e-${randomUUID().slice(0, 8)}@example.test`;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});

test.afterAll(async () => {
  await page?.close();
});

/** Types a request on a team page and sends it, with "Team decides" or a delivery type. */
async function ask(prompt: string, kind?: string) {
  await page.getByPlaceholder(/What can the .* team do for you\?/).fill(prompt);
  if (kind) await page.locator("form").getByText(kind, { exact: true }).first().click();
  await page.getByRole("button", { name: "Ask the team" }).click();
}

const room = () => page.getByRole("complementary").or(page.locator("aside")).last();

test("signs up and lands in the office", async () => {
  await page.goto("/sign-in");
  await page.getByPlaceholder("What the team will call you").fill("Erin Tester");
  await page.locator('input[type="email"]').fill(email);
  // A throwaway password for a throwaway account in the test database.
  await page.locator('input[type="password"]').fill(`e2e-${randomUUID()}`);
  await page.getByRole("button", { name: "Create account and meet the team" }).click();
  await expect(page.getByRole("link", { name: "Content & SEO", exact: true })).toBeVisible();
});

test("turns on demo mode", async () => {
  await page.goto("/models");
  const toggle = page.getByRole("switch", { name: "Demo mode" });
  if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
});

test("refuses off-topic work and says so", async () => {
  await page.goto("/teams/content-seo");
  await ask("Fix the bug in our checkout code");
  await expect(page.getByText("That's outside what Content & SEO does.")).toBeVisible();
});

test("asks in its own words; the lead plans and the team delivers", async () => {
  await page.goto("/teams/content-seo");
  await ask("Write a launch email for our new balcony garden kit");
  await expect(room().getByText(/^Plan for “.+”: Lia researches → Téo writes/)).toBeVisible();
  await expect(room().getByText(/Back to you, Téo/)).toBeVisible();
  await expect(
    room()
      .getByText(/is ready for you to review\./)
      .first(),
  ).toBeVisible();
});

test("approves the delivery", async () => {
  await page.goto("/waiting");
  await page.getByRole("link", { name: "Review" }).first().click();
  await expect(page.getByText(/launch email/i).first()).toBeVisible();
  await page.getByRole("button", { name: "Approve and deliver" }).click();
  await expect(page.getByText(/Delivered\./).first()).toBeVisible();
});

test("the board shows it done, and the card opens over the team", async () => {
  await page.goto("/teams/content-seo");
  const done = page
    .getByRole("region", { name: "Deliveries" })
    .getByRole("article")
    .filter({ hasText: "Approved first pass" });
  await done.getByRole("link", { name: /launch email/i }).click();
  await expect(page.getByRole("link", { name: "Open full page" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Open full page" })).toHaveCount(0);

  // A made-up delivery in the URL is ignored instead of breaking the page.
  await page.goto("/teams/content-seo?peek=not-a-delivery");
  await expect(page.getByRole("heading", { name: "Content & SEO", level: 1 })).toBeVisible();
});

test("folds the room and remembers it", async () => {
  await page.goto("/teams/content-seo");
  await page.getByRole("button", { name: "Fold the room" }).click();
  await expect(page.getByRole("complementary", { name: "Team room" })).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: "Room", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Team room" })).toBeVisible();
});

test("Enter twice in the docked box sends one request", async () => {
  await page.goto("/teams/content-seo");
  const cards = page.getByRole("region", { name: "Deliveries" }).getByRole("article");
  const before = await cards.count();
  const box = page.getByPlaceholder(/What can the .* team do for you?/);
  await box.fill("A short post about rooftop tomatoes");
  await box.dispatchEvent("keydown", { key: "Enter" });
  await box.dispatchEvent("keydown", { key: "Enter" });
  await expect(box).toHaveValue("");
  await expect(cards).toHaveCount(before + 1);
  await page.waitForTimeout(2000);
  await expect(cards).toHaveCount(before + 1);
});

test("on a phone the menu stays folded until you open it", async () => {
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/teams/content-seo");
  const hire = page.getByRole("link", { name: "Hire a team" });
  await expect(page.getByRole("heading", { name: "Content & SEO", level: 1 })).toBeInViewport();
  await expect(hire).toBeHidden();
  await page.getByRole("button", { name: "Open menu" }).click();
  await hire.click();
  await expect(page).toHaveURL(/\/hire$/);
  await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  await expect(hire).toBeHidden();
  if (desktop) await page.setViewportSize(desktop);
});

test("stops at a checkpoint until you say go on", async () => {
  await page.goto("/teams/content-seo");
  await ask("A case study about a bakery that doubled online orders", "Case study");
  // After sending, the box starts fresh.
  await expect(page.getByText("Request sent.")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Team decides" })).toBeChecked();
  await expect(page.getByText("Request sent.")).toHaveCount(0);
  await page.goto("/waiting");
  await expect(page.getByText("wants your OK before the team goes on")).toBeVisible();
  await page.getByRole("button", { name: "Go on" }).click();
  await expect(page.getByText("wants your OK before the team goes on")).toHaveCount(0);
  await expect(
    page.getByText("A case study about a bakery that doubled online orders"),
  ).toBeVisible();
});

test("an agent asks before using a tool, and you allow it", async () => {
  await page.goto("/teams/content-seo");
  await page.getByRole("link", { name: /Lia/ }).first().click();
  const webSearch = page.getByRole("group", { name: "Search the web" });
  await webSearch.getByText("Asks first", { exact: true }).click();
  await expect(webSearch.getByRole("radio", { name: "Asks first" })).toBeChecked();

  await page.goto("/teams/content-seo");
  await ask("A newsletter about city beekeeping", "Newsletter");
  await page.goto("/waiting");
  await expect(page.getByText(/wants to use/)).toBeVisible();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(page.getByText(/wants to use/)).toHaveCount(0);
});
