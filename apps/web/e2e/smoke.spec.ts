import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Home → token sheet → sell confirm, on a phone-width screen, driven by the
 * keyboard, with screen-reader basics checked on each screen. The API is mocked
 * with fixed CoinGecko-shaped data, so the numbers below are the fixture's.
 */

const API = "http://api.e2e.test";
const WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const MINT = "Bonk1111111111111111111111111111111111111111";

const holding = {
  mint: MINT,
  name: "Test Meme",
  symbol: "MEME",
  imageUrl: null,
  amount: 1_000_000,
  priceUsd: 0.0042,
  shownValueUsd: 4200,
  ifSoldNowUsd: 2950,
  gapUsd: 1250,
  gapPct: 1250 / 4200,
  liquidityUsd: 80_000,
  poolCount: 2,
  noLiquidity: false,
};

const realValue = {
  address: WALLET,
  holdings: [holding],
  untracked: ["Unk111111111111111111111111111111111111111"],
  untrackedCount: 1,
  notCheckedCount: 0,
  totals: { shownValueUsd: 4200, ifSoldNowUsd: 2950, gapUsd: 1250, gapPct: 1250 / 4200 },
  asOf: new Date().toISOString(),
  source: "CoinGecko",
};

const option = (id: string, kind: string, title: string, receiveUsd: number, parts = 1) => ({
  id,
  kind,
  title,
  summary: `${title} summary`,
  sellTokens: 1_000_000,
  receiveUsd,
  vsDumpUsd: receiveUsd - 2950,
  parts: Array.from({ length: parts }, (_, index) => ({
    index,
    tokens: 1_000_000 / parts,
    afterHours: index * 2,
    receiveUsd: receiveUsd / parts,
  })),
  durationHours: parts > 1 ? (parts - 1) * 2 : 0,
  slices: [],
});

const exitOptions = {
  token: {
    address: MINT,
    name: "Test Meme",
    symbol: "MEME",
    imageUrl: null,
    priceUsd: 0.0042,
    decimals: 6,
    liquidityUsd: 80_000,
    volume24hUsd: 120_000,
  },
  balance: {
    decimals: 6,
    rawAmount: "1000000000000",
    amount: 1_000_000,
    sellableRawAmount: "1000000000000",
    sellableAmount: 1_000_000,
    frozen: false,
  },
  analysis: {
    amount: 1_000_000,
    priceUsd: 0.0042,
    shownValueUsd: 4200,
    dumpNow: option("dump", "dump", "Dump it all now", 2950),
    options: [
      option("split", "split", "Split across pools", 3240),
      option("over-time", "over-time", "Sell over 6 hours", 3610, 4),
    ],
    buyFlowUsdPerHour: 900,
    poolsUsed: 2,
  },
  asOf: new Date().toISOString(),
  source: "CoinGecko",
};

const preparedSell = {
  sell: { mint: MINT, symbol: "MEME", amount: 1_000_000, amountRaw: "1000000000000" },
  receive: {
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    symbol: "USDC",
    amount: 3050.12,
    minAmount: 3019.61,
    slippageBps: 100,
  },
  jupiter: {
    outUsd: 3050.12,
    priceImpactPct: 0.081,
    route: [{ label: "Orca", percent: 100 }],
    contextSlot: 1,
  },
  coingecko: { estimateUsd: 3240, shownValueUsd: 4200, priceUsd: 0.0042 },
  differencePct: -0.0586,
  warning: "Jupiter's quote is 5.9% below CoinGecko's estimate.",
  costs: {
    networkFeeSol: 0.000105,
    networkFeeUsd: 0.02,
    priorityFeeSol: 0.0001,
    accountRentSol: 0,
    accountRentUsd: null,
    swapFeesUsd: null,
  },
  // Never signed in this test: approving needs a connected wallet.
  transaction: "AA==",
  lastValidBlockHeight: 1,
  source: "Jupiter",
};

async function mockApi(page: Page) {
  const cors = (route: Route) => ({
    "access-control-allow-origin": route.request().headers()["origin"] ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
  });
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const headers = cors(route);
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers, json: body });

    if (url.pathname === `/wallets/${WALLET}/real-value`) return json(realValue);
    if (url.pathname === `/wallets/${WALLET}/tokens/${MINT}/exit-options`) return json(exitOptions);
    if (url.pathname === "/sell/prepare" && req.method() === "POST") return json(preparedSell);
    // Everything else (insights, history, session, auto mode, exit line) is
    // outside this flow: answer like a signed-out, empty API.
    return json({ error: "not_found", message: "Not in this test" }, 404);
  });
}

/** Screen-reader basics that hold on every screen. */
async function expectA11yBasics(page: Page) {
  await expect(page.locator("html")).toHaveAttribute("lang", /.+/);
  await expect(page.getByRole("main")).toHaveCount(1);
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const named = (el: Element) =>
      (el.getAttribute("aria-label") ?? "").trim() ||
      el.getAttribute("aria-labelledby") ||
      (el.textContent ?? "").trim() ||
      el.getAttribute("title");
    for (const el of document.querySelectorAll("button, a[href], [role=button], [role=radio]")) {
      if (visible(el) && !named(el)) out.push(`unnamed control: ${el.outerHTML.slice(0, 120)}`);
    }
    for (const img of document.querySelectorAll("img")) {
      if (!img.hasAttribute("alt")) out.push(`img without alt: ${img.outerHTML.slice(0, 120)}`);
    }
    for (const input of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
      const id = input.id;
      const labelled =
        input.getAttribute("aria-label") ||
        input.getAttribute("aria-labelledby") ||
        input.closest("label") ||
        (id && document.querySelector(`label[for="${CSS.escape(id)}"]`));
      if (visible(input) && !labelled)
        out.push(`unlabelled field: ${input.outerHTML.slice(0, 120)}`);
    }
    return out;
  });
  expect(problems).toEqual([]);
}

/** Nothing wider than the phone screen. */
async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Press Tab until the element has focus (keyboard only, no clicks). */
async function tabTo(page: Page, target: ReturnType<Page["locator"]>, max = 60) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Could not reach the element with Tab");
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

test("home → token sheet → sell confirm, by keyboard at phone width", async ({ page }) => {
  await page.goto(`/?address=${WALLET}`);

  // Home: the real-value hero, per-token row, untracked line and attribution.
  await expect(page.getByText("If you sold", { exact: true })).toBeVisible();
  await expect(page.getByLabel("$4,200.00", { exact: false }).first()).toBeVisible();
  await expect(page.getByText(/1 token.*not tracked/i)).toBeVisible();
  await expect(page.getByRole("link", { name: "Data by CoinGecko API" }).first()).toBeVisible();
  const viewport = page.viewportSize();
  expect(viewport && viewport.width).toBeLessThanOrEqual(430);
  await expectNoSideScroll(page);
  await expectA11yBasics(page);

  // Open the token's sheet with the keyboard.
  const row = page.getByRole("button", { name: /^MEME: .* See exit options$/ });
  await tabTo(page, row);
  await page.keyboard.press("Enter");

  const sheet = page.getByRole("dialog", { name: "Ways out of MEME" });
  await expect(sheet).toBeVisible();
  const options = sheet.getByRole("radiogroup", { name: "Exit options" });
  await expect(options.getByRole("radio")).toHaveCount(3);
  await expect(options.getByRole("radio", { name: /Dump it all now.*\$2,950\.00/ })).toBeVisible();
  // Best option preselected, shown in dollars next to dumping now.
  await expect(
    options.getByRole("radio", { name: /Sell over 6 hours.*\$3,610\.00.*\+\$660\.00 vs dump now/ }),
  ).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByText(/not orders/)).toBeVisible();
  await expectNoSideScroll(page);
  await expectA11yBasics(page);

  // Escape closes the sheet and gives focus back to the row.
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(row).toBeFocused();

  // Reopen, pick "Split across pools" by keyboard, go to sell confirm.
  await page.keyboard.press("Enter");
  await expect(sheet).toBeVisible();
  const split = options.getByRole("radio", { name: /Split across pools/ });
  await tabTo(page, split);
  await page.keyboard.press("Enter");
  await expect(split).toHaveAttribute("aria-checked", "true");
  const review = sheet.getByRole("link", { name: "Review sale" });
  await expect(sheet.getByRole("link", { name: "Set up auto exit" })).toBeVisible();
  await tabTo(page, review);
  await page.keyboard.press("Enter");

  // Sell confirm: the picked option, a live quote, costs, and connect only here.
  await expect(page).toHaveURL(new RegExp(`/exit/${MINT}\\?wallet=${WALLET}&option=split`));
  await expect(page.getByRole("heading", { name: "Confirm sale" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Split across pools/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByLabel("Amount of MEME")).toHaveValue("1000000");

  const getQuote = page.getByRole("button", { name: "Get live quote" });
  await tabTo(page, getQuote);
  await page.keyboard.press("Enter");

  await expect(page.getByText("Confirmed by Jupiter's live quote")).toBeVisible();
  await expect(page.getByText("3,050.12 USDC")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "below CoinGecko" })).toBeVisible();
  await expect(page.getByText("Solana network fee")).toBeVisible();
  await expect(page.getByText("Swap fees (in quote)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect wallet to approve" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Data by CoinGecko API" }).first()).toBeVisible();
  await expectNoSideScroll(page);
  await expectA11yBasics(page);
});

test("home asks for no wallet connection", async ({ page }) => {
  await page.goto(`/?address=${WALLET}`);
  await expect(page.getByText("If you sold", { exact: true })).toBeVisible();
  // The header's wallet button is there, but no control on the page asks to connect.
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /connect/i })).toHaveCount(0);
  await expect(main.getByRole("link", { name: /connect/i })).toHaveCount(0);
});
