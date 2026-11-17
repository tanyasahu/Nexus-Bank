import { test, expect, type Page } from "@playwright/test";
import { API_URL, activatedCustomer, skipIfBackendDown, uniqueCustomer } from "./helpers";

/**
 * Visual review capture (docs/ai-assisted-development.md §4, step 5).
 * Opt-in: `VISUAL_REVIEW=1 npx playwright test visual-review`. Writes full-page
 * screenshots of every customer screen in standard, comfort and phone layouts
 * to `visual-review/` (gitignored), for a person or the lead agent to inspect.
 * It also fails on any page-level error or console error, so it doubles as a
 * smoke check of every route.
 */

test.skip(!process.env.VISUAL_REVIEW, "Set VISUAL_REVIEW=1 to capture review screenshots.");
test.beforeAll(async ({ request }) => skipIfBackendDown(request));

const SCREENS = [
  "/dashboard",
  "/accounts",
  "/transactions",
  "/statements",
  "/payments",
  "/payments/transfer",
  "/payments/upi",
  "/payments/bills",
  "/beneficiaries",
  "/alerts",
  "/profile",
  "/cards",
  "/insurance",
];

const LAYOUTS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, comfort: false },
  { name: "desktop-comfort", viewport: { width: 1440, height: 900 }, comfort: true },
  { name: "phone", viewport: { width: 390, height: 844 }, comfort: false },
  { name: "phone-comfort", viewport: { width: 390, height: 844 }, comfort: true },
];

async function capture(page: Page, dir: string, path: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  const file = `visual-review/${dir}/${path.replace(/^\//, "").replace(/\//g, "_") || "root"}.png`;
  await page.screenshot({ path: file, fullPage: true });
  // No horizontal page scroll at any width (design system rule).
  const overflow = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const widest = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => el.getBoundingClientRect().right > vw + 1)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} → ${Math.round(el.getBoundingClientRect().right)}px`)
      .slice(0, 3);
    return { scroll: document.documentElement.scrollWidth, vw, widest };
  });
  if (overflow.scroll > overflow.vw) errors.push(`horizontal overflow ${overflow.scroll}px > ${overflow.vw}px: ${overflow.widest.join(" | ")}`);
  expect.soft(errors, `errors on ${path} (${dir})`).toEqual([]);
}

for (const layout of LAYOUTS) {
  test(`capture all screens: ${layout.name}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(layout.viewport);
    await activatedCustomer(page, { ...uniqueCustomer(), firstName: `Visual${layout.name.replace(/\W/g, "")}` });
    const prefs = await page.request.patch(`${API_URL}/banking/preferences`, {
      data: { comfortMode: layout.comfort, comfortPrompted: true },
    });
    expect(prefs.ok()).toBe(true);
    // Account detail needs a real id.
    const accounts = await (await page.request.get(`${API_URL}/banking/accounts`)).json();
    for (const path of [...SCREENS, `/accounts/${accounts[0].id}`]) {
      await test.step(path, () => capture(page, layout.name, path));
    }
  });
}
