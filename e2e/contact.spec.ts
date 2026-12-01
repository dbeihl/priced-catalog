import { test, expect, type Page } from "@playwright/test";

const webMail = [
  {
    name: "Gmail",
    prefix: "https://mail.google.com/mail/?view=cm&",
    to: "to",
    subject: "su",
  },
  {
    name: "Outlook",
    prefix: "https://outlook.live.com/mail/0/deeplink/compose?",
    to: "to",
    subject: "subject",
  },
] as const;

async function stubWebMail(page: Page) {
  await page
    .context()
    .route(/^https:\/\/(mail\.google\.com|outlook\.live\.com)\//, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Web mail stand-in</title>",
      }),
    );
}

const webMailButton = (page: Page, name: string) =>
  page
    .getByRole("region", { name: "What needs a hand?" })
    .getByRole("button", {
      name: `Open in ${name} (opens in a new tab)`,
      exact: true,
    });

const phoneAgents = [
  [
    "iPhone",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  ],
  [
    "iPod",
    "Mozilla/5.0 (iPod touch; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  ],
  [
    "Android phone",
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  ],
] as const;
const desktopUserAgent =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
const layoutUserAgents = [
  ["phone", phoneAgents[0][1]],
  ["desktop", desktopUserAgent],
] as const;

async function blockExternalRequests(page: Page) {
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === "http://localhost:4173") {
      return route.continue();
    }
    return route.abort();
  });
}

async function setUserAgent(page: Page, userAgent: string) {
  await page.addInitScript((agent) => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: agent,
    });
  }, userAgent);
}

const contactIntro = "Start with a few details about the job.";
const layoutWidths = [320, 375, 390, 414, 430, 599, 600, 768, 899, 900, 1440];

type MeasuredBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
  clipped: boolean;
  label: string;
};

type ContactMeasure = {
  lines: string[];
  lineCount: number;
  boxes: MeasuredBox[];
  scrollWidth: number;
  clientWidth: number;
};

async function dropPrettyTextWrap(page: Page) {
  await page.evaluate(() => {
    const drop = (parent: CSSStyleSheet | CSSGroupingRule) => {
      const rules = parent.cssRules;
      for (let index = rules.length - 1; index >= 0; index -= 1) {
        const rule = rules[index];
        if (!rule) continue;
        if (
          rule instanceof CSSSupportsRule &&
          /text-wrap\s*:\s*pretty/.test(rule.conditionText)
        ) {
          parent.deleteRule(index);
          continue;
        }
        if (rule instanceof CSSGroupingRule) drop(rule);
        if (
          rule instanceof CSSStyleRule &&
          rule.style.getPropertyValue("text-wrap") === "pretty"
        ) {
          rule.style.removeProperty("text-wrap");
        }
      }
    };
    for (const sheet of [...document.styleSheets]) {
      if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
      drop(sheet);
    }
  });
}

async function measureContact(page: Page): Promise<ContactMeasure> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await document.fonts.load('400 14px "Archivo Variable"');
    await document.fonts.load('600 14px "Archivo Variable"');
  });
  return page.evaluate(() => {
    const lead = document.querySelector<HTMLElement>("#contact-help")!;
    const range = document.createRange();
    const textNode = document.createTreeWalker(lead, NodeFilter.SHOW_TEXT).nextNode();
    const lines: string[] = [];
    if (textNode?.textContent) {
      const value = textNode.textContent;
      let current = "";
      let top: number | null = null;
      for (let index = 0; index < value.length; index += 1) {
        range.setStart(textNode, index);
        range.setEnd(textNode, index + 1);
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          current += value[index];
          continue;
        }
        const lineTop = Math.round(rect.top);
        if (top === null || Math.abs(lineTop - top) <= 1) {
          current += value[index];
          top = top ?? lineTop;
        } else {
          const trimmed = current.trim();
          if (trimmed) lines.push(trimmed);
          current = value[index] ?? "";
          top = lineTop;
        }
      }
      const trimmed = current.trim();
      if (trimmed) lines.push(trimmed);
    }
    range.selectNodeContents(lead);
    const lineCount = [...range.getClientRects()].filter(
      (rect) => rect.width > 0 && rect.height > 0,
    ).length;
    const actions = document.querySelector<HTMLElement>(".contact-actions")!;
    const boxes = [...actions.querySelectorAll<HTMLButtonElement>("button")].map(
      (button) => {
        const box = button.getBoundingClientRect();
        let clipped =
          button.scrollWidth > button.clientWidth + 1 ||
          button.scrollHeight > button.clientHeight + 1;
        const seen = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
        let node = seen.nextNode();
        while (node) {
          if (node.parentElement?.closest(".sr-only")) {
            node = seen.nextNode();
            continue;
          }
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (rect.width === 0 || rect.height === 0) continue;
            if (
              rect.left < box.left - 1 ||
              rect.right > box.right + 1 ||
              rect.top < box.top - 1 ||
              rect.bottom > box.bottom + 1
            ) {
              clipped = true;
            }
          }
          node = seen.nextNode();
        }
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          right: box.right,
          bottom: box.bottom,
          clipped,
          label: button.innerText.replace(/\s+/g, " ").trim(),
        };
      },
    );
    return {
      lines,
      lineCount,
      boxes,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    };
  });
}

function actionRows(boxes: MeasuredBox[]) {
  const rows: MeasuredBox[][] = [];
  for (const box of [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.find((candidate) => Math.abs(candidate[0]!.y - box.y) <= 1);
    if (row) row.push(box);
    else rows.push([box]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

type ActionLine = {
  label: string;
  lines: string[];
  loneArrow: boolean;
  overflow: number;
  touchesBorder: boolean;
};

async function enlargeText(page: Page, factor: number) {
  await page.evaluate((scale) => {
    const elements = [...document.querySelectorAll<HTMLElement>("body *")];
    const sizes = elements.map((element) =>
      parseFloat(getComputedStyle(element).fontSize),
    );
    elements.forEach((element, index) => {
      const size = sizes[index];
      if (size && Number.isFinite(size)) element.style.fontSize = `${size * scale}px`;
    });
  }, factor);
}

async function readActionLines(page: Page): Promise<ActionLine[]> {
  return page.evaluate(() => {
    const arrow = "↗";
    const actions = document.querySelector<HTMLElement>(".contact-actions")!;
    return [...actions.querySelectorAll<HTMLButtonElement>("button")].map((button) => {
      const range = document.createRange();
      const lines: string[] = [];
      let current = "";
      let top: number | null = null;
      const flush = () => {
        const trimmed = current.trim();
        if (trimmed) lines.push(trimmed);
        current = "";
      };
      const seen = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      let node = seen.nextNode();
      while (node) {
        if (node.parentElement?.closest(".sr-only")) {
          node = seen.nextNode();
          continue;
        }
        const value = node.textContent ?? "";
        for (let index = 0; index < value.length; index += 1) {
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          const rect = range.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) {
            current += value[index];
            continue;
          }
          const lineTop = Math.round(rect.top);
          if (top === null || Math.abs(lineTop - top) <= 1) {
            current += value[index];
            top = top ?? lineTop;
          } else {
            flush();
            current = value[index] ?? "";
            top = lineTop;
          }
        }
        node = seen.nextNode();
      }
      flush();
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      const innerLeft = box.left + parseFloat(style.borderLeftWidth);
      const innerRight = box.right - parseFloat(style.borderRightWidth);
      let touchesBorder = false;
      const again = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      let text = again.nextNode();
      while (text) {
        if (!text.parentElement?.closest(".sr-only")) {
          range.selectNodeContents(text);
          for (const rect of range.getClientRects()) {
            if (rect.width === 0 || rect.height === 0) continue;
            if (rect.left <= innerLeft + 0.5 || rect.right >= innerRight - 0.5) {
              touchesBorder = true;
            }
          }
        }
        text = again.nextNode();
      }
      return {
        label: button.innerText.replace(/\s+/g, " ").trim(),
        lines,
        loneArrow: lines.some((line) => line === arrow),
        overflow: button.scrollWidth - button.clientWidth,
        touchesBorder,
      };
    });
  });
}

async function loneLastRowButtons(page: Page) {
  const bands: Array<[number, number]> = [
    [320, 599],
    [600, 899],
    [900, 1243],
    [1244, 1920],
  ];
  const failures: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("./");
  await page.evaluate(() => document.fonts.ready);
  for (const [from, to] of bands) {
    await page.setViewportSize({ width: from, height: 900 });
    const start = await page.evaluate(
      () => document.querySelector(".contact-actions")!.getBoundingClientRect().width,
    );
    await page.setViewportSize({ width: to, height: 900 });
    const end = await page.evaluate(
      () => document.querySelector(".contact-actions")!.getBoundingClientRect().width,
    );
    const rowWidths = Array.from({ length: to - from + 1 }, (_, index) => {
      const span = to - from;
      return span === 0 ? end : start + ((end - start) * index) / span;
    });
    failures.push(
      ...(await page.evaluate(
        ({ widths, bandFrom }) => {
          const actions = document.querySelector<HTMLElement>(".contact-actions");
          if (!actions) return ["missing contact actions"];
          const saved = actions.style.width;
          const problems: string[] = [];
          try {
            widths.forEach((rowWidth, index) => {
              const viewport = bandFrom + index;
              actions.style.width = `${rowWidth}px`;
              void actions.offsetWidth;
              const buttons = [...actions.querySelectorAll<HTMLButtonElement>("button")];
              const tops: number[] = [];
              const counts: number[] = [];
              for (const button of buttons) {
                const top = button.getBoundingClientRect().top;
                const row = tops.findIndex((candidate) => Math.abs(candidate - top) <= 1);
                if (row === -1) {
                  tops.push(top);
                  counts.push(1);
                } else counts[row] = (counts[row] ?? 0) + 1;
              }
              const last = counts.at(-1) ?? 0;
              if (counts.length > 1 && last === 1 && counts.slice(0, -1).some((count) => count > 1)) {
                problems.push(`${viewport}px ${counts.join("+")}`);
              }
            });
          } finally {
            actions.style.width = saved;
          }
          return problems;
        },
        { widths: rowWidths, bandFrom: from },
      )),
    );
  }
  return failures;
}

function expectEvenActionGrid(boxes: MeasuredBox[], where: string) {
  const rows = actionRows(boxes);
  const shape = rows.map((row) => row.map((box) => Math.round(box.width)));
  expect.soft(
    rows.map((row) => row.length),
    `${where} rows ${JSON.stringify(shape)} labels ${boxes.map((box) => box.label).join(" | ")}`,
  ).toEqual([2, 2]);
  if (rows.length !== 2 || rows.some((row) => row.length !== 2)) return;
  const widths = boxes.map((box) => box.width);
  expect.soft(
    Math.max(...widths) - Math.min(...widths),
    `${where} widths ${widths.map((width) => width.toFixed(1)).join(",")}`,
  ).toBeLessThanOrEqual(1);
  const [top, bottom] = rows;
  expect.soft(Math.abs(top![0]!.x - bottom![0]!.x), `${where} left edges`).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(top![1]!.x - bottom![1]!.x), `${where} column edges`).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(top![0]!.right - bottom![0]!.right), `${where} left column`).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(top![1]!.right - bottom![1]!.right), `${where} right edges`).toBeLessThanOrEqual(1);
  const gaps = [
    top![1]!.x - top![0]!.right,
    bottom![1]!.x - bottom![0]!.right,
    bottom![0]!.y - top![0]!.bottom,
    bottom![1]!.y - top![1]!.bottom,
  ];
  expect.soft(
    Math.min(...gaps),
    `${where} gaps ${gaps.map((gap) => gap.toFixed(1)).join(",")}`,
  ).toBeGreaterThan(0);
  expect.soft(
    Math.max(...gaps) - Math.min(...gaps),
    `${where} uneven gaps ${gaps.map((gap) => gap.toFixed(1)).join(",")}`,
  ).toBeLessThanOrEqual(1);
}

test("Email placeholder fits at narrow widths on phone and desktop browsers", async ({
  page,
}) => {
  await blockExternalRequests(page);

  for (const [device, userAgent] of layoutUserAgents) {
    await setUserAgent(page, userAgent);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("./");
      const email = page.getByLabel("Email", { exact: true });
      const measurement = await email.evaluate((input) => {
        const style = getComputedStyle(input);
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d")!;
        context.font = style.font;
        const borderBox = input.getBoundingClientRect().width;
        return {
          contentWidth: borderBox -
            parseFloat(style.borderLeftWidth) -
            parseFloat(style.borderRightWidth) -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight),
          placeholderWidth: context.measureText(input.placeholder).width,
        };
      });

      expect.soft(
        measurement.placeholderWidth,
        `${device} browser at ${width}px: ${JSON.stringify(measurement)}`,
      ).toBeLessThanOrEqual(measurement.contentWidth);
    }
  }
});

test("contact fields stay readable with enlarged text at 390px", async ({
  page,
}) => {
  await blockExternalRequests(page);
  await setUserAgent(page, phoneAgents[0][1]);

  for (const zoom of ["text", "root"] as const) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("./");
    if (zoom === "text") {
      await page.evaluate(() => {
        const elements = [...document.querySelectorAll<HTMLElement>("*")];
        const sizes = elements.map((element) =>
          parseFloat(getComputedStyle(element).fontSize),
        );
        elements.forEach((element, index) => {
          element.style.fontSize = `${sizes[index] * 1.5}px`;
        });
      });
    } else {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
    }
    await page.evaluate(() => document.fonts.ready);

    const nameLabel = page.locator('label[for="contact-name"]');
    const geometry = await nameLabel.evaluate((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const lineTops = new Set(
        [...range.getClientRects()].map((rect) => Math.round(rect.top)),
      );
      const nameInput = document.querySelector<HTMLInputElement>("#contact-name")!;
      const emailInput = document.querySelector<HTMLInputElement>("#contact-email")!;
      const nameBox = nameInput.getBoundingClientRect();
      const emailBox = emailInput.getBoundingClientRect();
      const style = getComputedStyle(nameInput);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      context.font = style.font;
      return {
        nameLabelLineCount: lineTops.size,
        aligned: Math.abs(nameBox.y - emailBox.y) < 1,
        stacked:
          Math.abs(nameBox.x - emailBox.x) < 1 &&
          Math.abs(nameBox.width - emailBox.width) < 1,
        nameContentWidth:
          nameBox.width -
          parseFloat(style.borderLeftWidth) -
          parseFloat(style.borderRightWidth) -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight),
        nameHintWidth: context.measureText(nameInput.placeholder).width,
      };
    });

    expect.soft(
      geometry.nameLabelLineCount,
      `${zoom} enlargement: Name label should remain on one line`,
    ).toBe(1);
    expect.soft(
      geometry.aligned || geometry.stacked,
      `${zoom} enlargement: Name and Email inputs should align or stack cleanly`,
    ).toBe(true);
    expect.soft(
      geometry.nameHintWidth,
      `${zoom} enlargement: ${JSON.stringify(geometry)}`,
    ).toBeLessThanOrEqual(geometry.nameContentWidth);
  }
});

for (const [device, userAgent] of phoneAgents) {
  test(`${device} visitors can copy the email address without filling the form`, async ({
    page,
  }) => {
    await blockExternalRequests(page);
    await setUserAgent(page, userAgent);
    await page.addInitScript(() => {
      (window as unknown as { copied: string[] }).copied = [];
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            (window as unknown as { copied: string[] }).copied.push(text);
          },
        },
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("./");
    const contact = page.getByRole("region", { name: "What needs a hand?" });
    const actions = contact.locator(".contact-actions");
    await expect(actions.getByRole("button")).toHaveText([
      "Open email draft ↗",
      "Copy email address",
      "Copy request",
    ]);
    await expect(page.locator("body")).not.toContainText(/Gmail|Outlook/);
    await actions
      .getByRole("button", { name: "Copy email address", exact: true })
      .click();
    await expect(contact.getByRole("status")).toContainText(
      "Email address copied",
    );
    expect(
      await page.evaluate(() => (window as unknown as { copied: string[] }).copied),
    ).toEqual(["info@kamotec.io"]);
    await expect(contact.getByLabel("Email", { exact: true })).toHaveValue("");
    await expect(
      contact.getByLabel("What needs doing?", { exact: true }),
    ).toHaveValue("");
  });
}

test("phone address-copy failure leaves the address visible and selectable", async ({
  page,
}) => {
  await blockExternalRequests(page);
  await setUserAgent(page, phoneAgents[0][1]);
  await page.setViewportSize({ width: 932, height: 430 });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new Error("Clipboard denied");
        },
      },
    }),
  );
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  await contact
    .getByRole("button", { name: "Copy email address", exact: true })
    .click();
  await expect(contact.getByRole("status")).toHaveText(
    "Copy was unavailable. Select and copy this address: info@kamotec.io",
  );
  const address = contact.getByRole("link", { name: "info@kamotec.io" });
  await expect(address).toBeVisible();
  expect(
    await address.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return selection?.toString();
    }),
  ).toBe("info@kamotec.io");
});

test("phone contact actions stay full width while address copy is pending", async ({
  page,
}) => {
  await blockExternalRequests(page);
  await setUserAgent(page, phoneAgents[0][1]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () =>
          new Promise<void>((resolve) => {
            (window as unknown as { finishAddressCopy: () => void }).finishAddressCopy =
              resolve;
          }),
      },
    });
  });

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("./");
    const actions = page
      .getByRole("region", { name: "What needs a hand?" })
      .locator(".contact-actions");
    const buttons = actions.getByRole("button");
    const positions = () =>
      actions.evaluate((container) => {
        const parent = container.getBoundingClientRect();
        return Array.from(container.querySelectorAll("button"), (button) => {
          const box = button.getBoundingClientRect();
          return [box.x - parent.x, box.y - parent.y, box.width, box.height];
        });
      });
    const before = await positions();
    expect(new Set(before.map((box) => box[2])).size).toBe(1);
    expect(before[0]![1]).toBeLessThan(before[1]![1]);
    expect(before[1]![1]).toBeLessThan(before[2]![1]);

    await buttons.nth(1).click();
    await expect(buttons.nth(1)).toHaveText("Copying email address...");
    expect(await positions()).toEqual(before);
    await page.evaluate(() =>
      (window as unknown as { finishAddressCopy: () => void }).finishAddressCopy(),
    );
  }
});

for (const [device, userAgent, width] of [
  [
    "iPad",
    "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1",
    1024,
  ],
  [
    "Android tablet",
    "Mozilla/5.0 (Linux; Android 14; SM-X900) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    1024,
  ],
  [
    "narrow desktop",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    320,
  ],
] as const) {
  test(`${device} keeps the Gmail and Outlook web buttons`, async ({ page }) => {
    await blockExternalRequests(page);
    await setUserAgent(page, userAgent);
    await page.setViewportSize({ width, height: 844 });
    await page.goto("./");
    const contact = page.getByRole("region", { name: "What needs a hand?" });
    await expect(contact.getByRole("button")).toHaveText([
      "Open email draft ↗",
      "Open in Gmail (opens in a new tab) ↗",
      "Open in Outlook (opens in a new tab) ↗",
      "Copy request",
    ]);
    await expect(contact).toContainText("Opens a draft in your email app, Gmail or Outlook.");
    await expect(
      contact.getByRole("button", { name: "Copy email address", exact: true }),
    ).toHaveCount(0);
  });
}

test("visitor can prepare and copy a walkthrough before browsing services", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          (window as unknown as { copied: string }).copied = text;
        },
      },
    });
  });
  const submissions: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") submissions.push(request.url());
  });
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  await expect(contact.getByLabel("Email", { exact: true })).toBeVisible();
  await expect(
    contact.getByLabel("What needs doing?", { exact: true }),
  ).toBeVisible();
  const contactBox = await contact.boundingBox();
  const catalogBox = await page
    .getByRole("heading", { name: "Small jobs. A real difference." })
    .boundingBox();
  expect(contactBox!.y).toBeLessThan(catalogBox!.y);
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(contact.getByLabel("Email", { exact: true })).toBeFocused();
  await contact.getByLabel("Name (optional)").fill("Sam");
  await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
  await contact.getByLabel("Town or ZIP (optional)").fill("Westfield");
  await contact
    .getByLabel("What needs doing?", { exact: true })
    .fill("Fix the entry door & trim.");
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(contact.getByRole("status")).toContainText("Request copied");
  const copied = await page.evaluate(
    () => (window as unknown as { copied: string }).copied,
  );
  expect(copied).toContain("Reply email: sam@example.com");
  expect(copied).toContain("Fix the entry door & trim.");
  await expect(
    contact.getByLabel("What needs doing?", { exact: true }),
  ).toHaveValue("Fix the entry door & trim.");
  expect(submissions).toEqual([]);
  expect(
    await page.evaluate(() => ({
      local: localStorage.length,
      session: sessionStorage.length,
      cookies: document.cookie,
    })),
  ).toEqual({ local: 0, session: 0, cookies: "" });
});

test("clipboard failure retains the current estimate and editable request", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new Error("Clipboard denied");
        },
      },
    }),
  );
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
  await contact
    .getByLabel("What needs doing?", { exact: true })
    .fill("Replace the trim.");
  await page
    .getByRole("searchbox", { name: "Search services" })
    .fill("baseboard");
  const row = page.getByRole("listitem").filter({
    has: page.getByRole("button", {
      name: "Baseboard — new install",
      exact: true,
    }),
  });
  await row.getByRole("button", { name: "Add", exact: true }).click();
  const mobile = (page.viewportSize()?.width ?? 1440) < 1200;
  const estimate = mobile
    ? page.locator("details.estimate-mobile")
    : page.getByRole("complementary");
  if (mobile) await estimate.locator("summary").click();
  await estimate.getByRole("spinbutton").fill("120");
  await estimate.getByRole("link", { name: "Request a walkthrough" }).click();
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(contact.getByRole("status")).toContainText(
    "Copy was unavailable",
  );
  await expect(contact.getByLabel("Your request text")).toContainText(
    "Baseboard — new install: 120 linear ft",
  );
  await expect(contact.getByLabel("Your request text")).not.toContainText("$");
  await expect(
    contact.getByLabel("What needs doing?", { exact: true }),
  ).toHaveValue("Replace the trim.");
  if (mobile) {
    await page
      .getByRole("searchbox", { name: "Search services" })
      .scrollIntoViewIfNeeded();
    await estimate.locator("summary").click();
  }
  await estimate.getByRole("spinbutton").fill("240");
  await estimate.getByRole("link", { name: "Request a walkthrough" }).click();
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(contact.getByLabel("Your request text")).toContainText(
    "240 linear ft",
  );
  if (mobile) {
    await page
      .getByRole("searchbox", { name: "Search services" })
      .scrollIntoViewIfNeeded();
    await estimate.locator("summary").click();
  }
  await estimate.getByRole("button", { name: "Remove" }).click();
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(contact.getByLabel("Your request text")).not.toContainText(
    "Baseboard",
  );
});

test("long drafts use selectable text and whitespace-only jobs remain invalid", async ({
  page,
}) => {
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
  const message = contact.getByLabel("What needs doing?", { exact: true });
  await message.fill("   ");
  await contact
    .getByRole("button", { name: "Open email draft", exact: true })
    .click();
  await expect(message).toBeFocused();
  await expect(contact.getByRole("status")).toBeEmpty();
  await message.fill("A repair detail. ".repeat(200));
  await contact
    .getByRole("button", { name: "Open email draft", exact: true })
    .click();
  await expect(contact.getByRole("status")).toContainText(
    "too long for a reliable email link",
  );
  await expect(contact.getByLabel("Your request text")).toContainText(
    "A repair detail.",
  );
  expect(page.url()).not.toContain("mailto:");
});

test("mobile contact stays above the catalog without document overflow", async ({
  page,
}) => {
  for (const width of [320, 390, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("./");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const heading = await page
      .getByRole("heading", { name: "What needs a hand?" })
      .boundingBox();
    const email = await page.getByLabel("Email", { exact: true }).boundingBox();
    expect(heading!.y).toBeLessThan(844);
    expect(email!.y + email!.height).toBeLessThan(844);
  }
});

test("details return to contact and sources remain navigable", async ({
  page,
}) => {
  await page.goto("./");
  await page
    .getByRole("button", { name: "Toilet replacement", exact: true })
    .click();
  const detail = page.getByRole("dialog");
  await expect(
    detail.getByRole("heading", { name: "Toilet replacement" }),
  ).toBeVisible();
  await expect(detail.locator("header")).toContainText("$185");
  await detail.getByRole("link", { name: "Request a walkthrough" }).click();
  await expect(detail).not.toBeVisible();
  await expect(page.getByLabel("Email", { exact: true })).toBeInViewport();
  const popupPromise = page.waitForEvent("popup");
  await page
    .getByRole("link", {
      name: "How we price (opens in a new tab)",
      exact: true,
    })
    .click();
  const sources = await popupPromise;
  await expect(
    sources.getByRole("heading", { name: "Market band sources" }),
  ).toBeVisible();
  expect(sources.url()).toContain("/priced-catalog/sources.html");
  await sources.close();
});

test("a viewed service joins the request without changing job text or the estimate", async ({
  page,
}) => {
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  const message = contact.getByLabel("What needs doing?", { exact: true });
  await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
  await message.fill("Bathroom is leaking.");
  await page
    .getByRole("button", { name: "Toilet replacement", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "Request a walkthrough" })
    .click();
  await expect(message).toHaveValue("Bathroom is leaking.");
  await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  const text = contact.getByLabel("Your request text");
  await expect(text).toContainText("Bathroom is leaking.");
  await expect(text).toContainText("Asked about: Toilet replacement");
  await expect(text).not.toContainText("Selected services");

  const row = page.getByRole("listitem").filter({
    has: page.getByRole("button", {
      name: "Toilet replacement",
      exact: true,
    }),
  });
  await row.getByRole("button", { name: "Add", exact: true }).click();
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(text).not.toContainText("Asked about");
  await expect(text).toContainText("- Toilet replacement");
  expect(
    (await text.textContent())!.split("Toilet replacement").length - 1,
  ).toBe(1);
});

test("copied feedback clears when the estimate changes the request", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async () => undefined },
    }),
  );
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
  await contact
    .getByLabel("What needs doing?", { exact: true })
    .fill("Replace the trim.");
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(contact.getByRole("status")).toContainText("Request copied");
  const row = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "TV mount", exact: true }),
  });
  await row.getByRole("button", { name: "Add", exact: true }).click();
  await expect(contact.getByRole("status")).toBeEmpty();
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  await expect(contact.getByRole("status")).toContainText("Request copied");
  await expect(contact.getByLabel("Your request text")).toContainText(
    "- TV mount",
  );
});

test("desktop request form is one wide card with the job box beside the details", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  const card = (await contact.boundingBox())!;
  const email = (await contact
    .getByLabel("Email", { exact: true })
    .boundingBox())!;
  const job = (await contact
    .getByLabel("What needs doing?", { exact: true })
    .boundingBox())!;
  const action = (await contact
    .getByRole("button", { name: "Open email draft", exact: true })
    .boundingBox())!;
  expect(card.width).toBeGreaterThan(1000);
  expect(job.x).toBeGreaterThan(email.x + email.width);
  expect(action.y + action.height).toBeLessThan(card.y + card.height);
});

test("recent work photos load with plain captions and no prices", async ({
  page,
}) => {
  await page.goto("./");
  const photos = page.locator("figure:has(img)");
  await expect(photos).toHaveCount(4);
  await expect(photos.locator("figcaption")).toHaveText([
    "Recent work: workshop build",
    "Bathroom fan",
    "Mini-split install, photo 1 of 2",
    "Mini-split install, photo 2 of 2",
  ]);
  for (const photo of await photos.all()) {
    const img = photo.getByRole("img");
    await expect(img).toHaveAttribute("alt", /\w/);
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
    await expect(photo).not.toContainText("$");
  }
  await expect(
    page.getByRole("region", { name: "Recent work" }).getByRole("img"),
  ).toHaveCount(3);
});

test("Gmail and Outlook open a compose window with the copied request", async ({
  page,
}) => {
  await setUserAgent(page, desktopUserAgent);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          (window as unknown as { copied: string }).copied = text;
        },
      },
    });
  });
  await stubWebMail(page);
  const submissions: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") submissions.push(request.url());
  });
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  await expect(contact).toContainText(
    "If nothing opens, copy the request and paste it into an email to info@kamotec.io.",
  );
  await contact.getByLabel("Name (optional)").fill("Sam");
  await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
  const job = contact.getByLabel("What needs doing?", { exact: true });
  await job.fill("Fix the entry door & trim.\nThe frame sticks.");
  await page
    .getByRole("listitem")
    .filter({
      has: page.getByRole("button", { name: "TV mount", exact: true }),
    })
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await contact
    .getByRole("button", { name: "Copy request", exact: true })
    .click();
  const copied = await page.evaluate(
    () => (window as unknown as { copied: string }).copied,
  );
  expect(copied).toContain("- TV mount");

  for (const mail of webMail) {
    const [compose] = await Promise.all([
      page.context().waitForEvent("page"),
      webMailButton(page, mail.name).click(),
    ]);
    await compose.waitForLoadState();
    const url = compose.url();
    expect(url.startsWith(mail.prefix)).toBe(true);
    expect(url).not.toContain("+");
    expect(url).toContain("%0A");
    const params = new URL(url).searchParams;
    expect(params.get(mail.to)).toBe("info@kamotec.io");
    expect(params.get(mail.subject)).toBe("Walkthrough request");
    expect(params.get("body")).toBe(copied);
    expect(await compose.evaluate(() => window.opener)).toBeNull();
    expect(await compose.evaluate(() => document.referrer)).toBe("");
    await compose.close();
    await expect(contact.getByRole("status")).toContainText(mail.name);
    await expect(contact.getByRole("status")).not.toContainText("sent");
  }

  await job.fill("Only the trim now.");
  const [compose] = await Promise.all([
    page.context().waitForEvent("page"),
    webMailButton(page, "Gmail").click(),
  ]);
  await compose.waitForLoadState();
  const body = new URL(compose.url()).searchParams.get("body")!;
  expect(body).toContain("Only the trim now.");
  expect(body).not.toContain("entry door");
  expect(submissions).toEqual([]);
});

test("web mail opens nothing for an invalid or overlong request and works from the keyboard", async ({
  page,
  browserName,
}) => {
  await setUserAgent(page, desktopUserAgent);
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await stubWebMail(page);
  await page.goto("./");
  const contact = page.getByRole("region", { name: "What needs a hand?" });
  const message = contact.getByLabel("What needs doing?", { exact: true });
  const pages = () => page.context().pages().length;
  for (const mail of webMail) {
    await message.fill("Fix the gate.");
    await webMailButton(page, mail.name).click();
    await expect(contact.getByLabel("Email", { exact: true })).toBeFocused();
    await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
    await message.fill("   ");
    await webMailButton(page, mail.name).click();
    await expect(message).toBeFocused();
    await expect(contact.getByRole("status")).toBeEmpty();
    await message.fill("A repair detail. ".repeat(200));
    await webMailButton(page, mail.name).click();
    await expect(contact.getByRole("status")).toContainText(
      "too long for a reliable email link",
    );
    await expect(contact.getByLabel("Your request text")).toContainText(
      "A repair detail.",
    );
    await contact.getByLabel("Email", { exact: true }).fill("");
  }
  await page.waitForTimeout(300);
  expect(pages()).toBe(1);

  await contact.getByLabel("Email", { exact: true }).fill("sam@example.com");
  await message.fill("Fix the gate.");
  await contact
    .getByRole("button", { name: "Open email draft", exact: true })
    .focus();
  for (const mail of webMail) {
    await page.keyboard.press(tab);
    await expect(webMailButton(page, mail.name)).toBeFocused();
    const [compose] = await Promise.all([
      page.context().waitForEvent("page"),
      page.keyboard.press("Enter"),
    ]);
    await compose.close();
  }
  await page.keyboard.press(tab);
  await expect(
    contact.getByRole("button", { name: "Copy request", exact: true }),
  ).toBeFocused();
});

for (const width of [320, 390]) {
  test(`the pricing sources page stays at screen width on a ${width}px phone`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("./sources.html");
    await expect(
      page.getByRole("heading", { name: "Market band sources" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]),
    ).toEqual([width, width]);
    await expect(
      page.getByRole("link", {
        name: "https://homeguide.com/costs/faucet-installation-cost (opens in a new tab)",
        exact: true,
      }),
    ).toBeVisible();
  });
}

test("contact intro and desktop action buttons keep an even layout", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await blockExternalRequests(page);

  for (const [device, userAgent] of layoutUserAgents) {
    await setUserAgent(page, userAgent);
    for (const width of layoutWidths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("./");
      const measured = await measureContact(page);
      const where = `${device} browser at ${width}px`;
      expect.soft(
        measured.lines.join(" ").replace(/\s+/g, " ").trim(),
        where,
      ).toBe(contactIntro);
      expect.soft(
        measured.scrollWidth,
        `${where} scrolls sideways ${measured.scrollWidth} > ${measured.clientWidth}`,
      ).toBeLessThanOrEqual(measured.clientWidth + 1);
      expect.soft(
        measured.boxes.filter((box) => box.clipped).map((box) => box.label),
        `${where} clipped labels`,
      ).toEqual([]);
      if (width === 1440) {
        expect.soft(
          (measured.lines.at(-1) ?? "").split(/\s+/).filter(Boolean).length,
          `${where} intro lines ${JSON.stringify(measured.lines)} boxes=${measured.lineCount}`,
        ).toBeGreaterThan(1);
        await dropPrettyTextWrap(page);
        const withoutPretty = await measureContact(page);
        expect.soft(
          (withoutPretty.lines.at(-1) ?? "").split(/\s+/).filter(Boolean).length,
          `${where} intro without text-wrap: pretty ${JSON.stringify(withoutPretty.lines)}`,
        ).toBeGreaterThan(1);
      }
      if (width === 390 && device === "desktop") {
        expectEvenActionGrid(measured.boxes, where);
      }
    }

    for (const scale of [1.5, 2]) {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.goto("./");
      await enlargeText(page, scale);
      const measured = await measureContact(page);
      const where = `${device} browser at 390px with text at ${scale * 100}%`;
      expect.soft(
        measured.scrollWidth,
        `${where} scrolls sideways ${measured.scrollWidth} > ${measured.clientWidth}`,
      ).toBeLessThanOrEqual(measured.clientWidth + 1);
      expect.soft(
        measured.boxes.filter((box) => box.clipped).map((box) => box.label),
        `${where} clipped labels`,
      ).toEqual([]);
    }

    if (device === "desktop") {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.goto("./");
      await page.evaluate(() => document.fonts.ready);
      const loneArrows = await page.evaluate(() => {
        const actions = document.querySelector<HTMLElement>(".contact-actions");
        if (!actions) return ["missing contact actions"];
        const inset = window.innerWidth - actions.getBoundingClientRect().width;
        const saved = actions.style.width;
        const failures: string[] = [];
        const arrowAlone = (button: HTMLButtonElement) => {
          const arrow = button.querySelector<HTMLElement>("[aria-hidden='true']");
          if (!arrow) return false;
          const arrowTop = Math.round(arrow.getBoundingClientRect().top);
          const range = document.createRange();
          const seen = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
          let node = seen.nextNode();
          while (node) {
            const parent = node.parentElement;
            if (
              parent &&
              !parent.closest(".sr-only") &&
              !parent.closest("[aria-hidden='true']")
            ) {
              range.selectNodeContents(node);
              for (const rect of range.getClientRects()) {
                if (rect.width > 0 && Math.abs(Math.round(rect.top) - arrowTop) <= 1) {
                  return false;
                }
              }
            }
            node = seen.nextNode();
          }
          return true;
        };
        try {
          for (let width = 320; width <= 389; width += 1) {
            actions.style.width = `${width - inset}px`;
            void actions.offsetWidth;
            for (const button of actions.querySelectorAll<HTMLButtonElement>("button")) {
              if (!arrowAlone(button)) continue;
              failures.push(`${width}px ${button.innerText.replace(/\s+/g, " ").trim()}`);
            }
          }
        } finally {
          actions.style.width = saved;
        }
        return failures;
      });
      expect.soft(loneArrows, "desktop action arrow sits on its own line").toEqual([]);

      await page.setViewportSize({ width: 320, height: 900 });
      await page.goto("./");
      await enlargeText(page, 2);
      const spilled = (await readActionLines(page))
        .filter((action) => action.overflow > 0 || action.touchesBorder)
        .map(
          (action) =>
            `${action.label} overflow=${action.overflow} touches=${action.touchesBorder} [${action.lines.join(" / ")}]`,
        );
      expect.soft(spilled, "desktop 320px with text at 200% spills a label").toEqual([]);
    }

    expect
      .soft(await loneLastRowButtons(page), `${device} lone button on the last action row`)
      .toEqual([]);
  }
});
