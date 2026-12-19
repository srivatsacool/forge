import { test, expect, type Page } from "@playwright/test";

async function openOperatorTools(page: Page) {
  await page.getByRole("button", { name: "Operator tools" }).click();
  await expect(
    page.getByRole("dialog", { name: "Operator tools" }),
  ).toBeVisible();
}

async function openToolSection(
  page: Page,
  sectionName:
    | "Approvals & orders"
    | "Inject event"
    | "Suppliers"
    | "Audit timeline"
    | "Spending policy"
    | "Shift summary"
    | "Ask FORGE",
) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: sectionName }).click();
  await expect(
    dialog.getByRole("heading", { name: sectionName }),
  ).toBeVisible();
  return dialog;
}

test.describe("Integrated operator buyer operations (Chrome)", () => {
  test("manual PO reduces budget and blocks duplicate coverage", async ({
    page,
    baseURL,
  }) => {
    const errors: string[] = [];
    const externalRequests: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url().startsWith("http") && !r.url().startsWith(baseURL!)) {
        externalRequests.push(r.url());
      }
    });

    await page.goto("/");
    await expect(page).toHaveURL(/\/factory$/);
    await expect(
      page.getByRole("region", { name: "Factory shift summary" }),
    ).toContainText("₹2,00,000");

    await openOperatorTools(page);
    const dialog = await openToolSection(page, "Inject event");

    await dialog.getByRole("combobox", { name: "Event", exact: true }).selectOption("manual");
    await dialog.getByRole("combobox", { name: "Supplier", exact: true }).selectOption("wrapnest");
    await dialog
      .getByLabel("Reason for manual order")
      .fill("Emergency film order");
    await dialog.getByRole("button", { name: "Preview event" }).click();

    const preview = dialog.getByRole("region", { name: "Event preview" });
    await expect(preview).toContainText("₹3,750");
    await dialog.getByRole("button", { name: "Apply event" }).click();
    await expect(dialog.getByRole("status")).toContainText(/confirmed/i);

    await expect(
      page.getByRole("region", { name: "Factory shift summary" }),
    ).toContainText("₹1,96,250");

    // Attempting a duplicate manual PO for already-covered film is blocked
    await dialog
      .getByLabel("Reason for manual order")
      .fill("Duplicate film check");
    await dialog.getByRole("button", { name: "Preview event" }).click();
    await expect(preview).toContainText(/already covered/i);
    await expect(
      dialog.getByRole("button", { name: "Apply event" }),
    ).toBeHidden();

    expect(errors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });

  test("cancellation requests cancelRequested first then releases funds upon confirmation", async ({
    page,
  }) => {
    await page.goto("/");
    await openOperatorTools(page);
    const dialog = await openToolSection(page, "Inject event");

    await dialog.getByRole("combobox", { name: "Event", exact: true }).selectOption("manual");
    await dialog.getByRole("combobox", { name: "Supplier", exact: true }).selectOption("wrapnest");
    await dialog
      .getByLabel("Reason for manual order")
      .fill("Order to cancel");
    await dialog.getByRole("button", { name: "Preview event" }).click();
    await dialog.getByRole("button", { name: "Apply event" }).click();
    await expect(dialog.getByRole("status")).toContainText(/confirmed/i);

    // Go to Approvals & orders and request cancellation
    await dialog
      .getByRole("button", { name: "Back to operator tools" })
      .click();
    await openToolSection(page, "Approvals & orders");
    await dialog
      .getByLabel("Cancellation reason")
      .fill("Found alternate stock");
    await dialog
      .getByRole("button", { name: "Request cancellation" })
      .click();
    await expect(dialog.getByRole("status")).toContainText(
      /cancellation requested/i,
    );
    await expect(dialog).toContainText("cancelRequested");

    // Funds are NOT released until supplier confirmation ticks
    await expect(
      page.getByRole("region", { name: "Factory shift summary" }),
    ).toContainText("₹1,96,250");

    // Step to shift end so cancel-confirm processes
    await dialog
      .getByRole("button", { name: "Back to operator tools" })
      .click();
    await dialog.getByRole("button", { name: "Step to shift end" }).click();

    await expect(
      page.getByRole("region", { name: "Factory shift summary" }),
    ).toContainText("₹2,00,000");

    await openToolSection(page, "Approvals & orders");
    await expect(dialog).toContainText("cancelled");
  });

  test("advances simulated time accurately to shift ends and updates shipped count", async ({
    page,
  }) => {
    await page.goto("/");
    await openOperatorTools(page);
    const dialog = page.getByRole("dialog");

    await expect(dialog).toContainText("Day 1 · 08:05 · Paused");
    await dialog.getByRole("button", { name: "Step to shift end" }).click();
    await expect(dialog).toContainText("Day 1 · 16:00 · Paused");
    await expect(
      page.getByRole("region", { name: "Factory shift summary" }),
    ).toContainText("20 / 100");

    await dialog.getByRole("button", { name: "Step to shift end" }).click();
    await expect(dialog).toContainText("Day 2 · 16:00 · Paused");
    await expect(
      page.getByRole("region", { name: "Factory shift summary" }),
    ).toContainText("40 / 100");

    await openToolSection(page, "Shift summary");
    await expect(dialog).toContainText("40 / 100");
  });

  test("Ask FORGE handles +50% demand what-if in isolation and identifies unsupported queries", async ({
    page,
  }) => {
    await page.goto("/");
    await openOperatorTools(page);
    const dialog = await openToolSection(page, "Ask FORGE");

    await dialog
      .getByRole("button", { name: "What if demand rises by 50?" })
      .click();
    await expect(dialog).toContainText("150 pumps (+50%)");
    await expect(dialog).toContainText("polytrail");
    await expect(dialog).toContainText("wrapnest");

    // Live target on HUD must remain 100
    await expect(
      page.getByRole("region", { name: "Factory shift summary" }),
    ).toContainText("0 / 100");

    await dialog
      .getByLabel("Question")
      .fill("What is the weather in Tokyo tomorrow?");
    await dialog.getByRole("button", { name: "Ask" }).click();
    await expect(dialog).toContainText(/Unsupported query in mock mode/i);
  });

  test("supports supplier edits, evidence verification, and offline/fault error controls", async ({
    page,
  }) => {
    await page.goto("/");
    await openOperatorTools(page);
    const dialog = await openToolSection(page, "Inject event");

    // 1. Edit supplier capacity and quality
    await dialog.getByRole("combobox", { name: "Event", exact: true }).selectOption("supplier");
    await dialog.getByRole("combobox", { name: "Supplier", exact: true }).selectOption("wrapnest");
    await dialog.getByLabel("Capacity in packs").fill("10");
    await dialog.getByLabel("Quality acceptance (%)").fill("75");
    await dialog.getByRole("button", { name: "Preview event" }).click();
    await dialog.getByRole("button", { name: "Apply event" }).click();
    await expect(dialog.getByRole("status")).toContainText(/updated/i);

    await dialog
      .getByRole("button", { name: "Back to operator tools" })
      .click();
    await openToolSection(page, "Suppliers");
    await dialog.getByText(/WrapNest · Packaging film/).click();
    await expect(dialog).toContainText("10 packs available");
    await expect(dialog).toContainText("75% acceptance");

    // 2. Toggle bulletin verification evidence to unverified
    await dialog
      .getByRole("button", { name: "Back to operator tools" })
      .click();
    await openToolSection(page, "Inject event");
    await dialog.getByRole("combobox", { name: "Event", exact: true }).selectOption("evidence");
    await dialog.getByRole("combobox", { name: "New state", exact: true }).selectOption("no");
    await dialog.getByRole("button", { name: "Preview event" }).click();
    await dialog.getByRole("button", { name: "Apply event" }).click();
    await expect(dialog.getByRole("status")).toContainText(/uncertain/i);

    await dialog
      .getByRole("button", { name: "Back to operator tools" })
      .click();
    await dialog.getByText("Evidence inbox", { exact: true }).click();
    await expect(dialog).toContainText("Unverified");

    // 3. Offline / model / import / reconnect error scenarios
    await dialog.getByText("Model routing and evidence", { exact: true }).click();
    await dialog.getByRole("checkbox", { name: "Simulate model unavailable" }).check();
    await expect(dialog).toContainText(
      "Model unavailable. Using deterministic explanations.",
    );

    const importFault = dialog.getByRole("checkbox", {
      name: "Simulate invalid inventory import",
    });
    await importFault.click();
    await expect(importFault).toBeChecked();

    const offlineFault = dialog.getByRole("checkbox", {
      name: "Simulate offline evidence feeds",
    });
    await offlineFault.click();
    await expect(offlineFault).toBeChecked();

    const reconnectFault = dialog.getByRole("checkbox", {
      name: "Simulate reconnect failed",
    });
    await reconnectFault.click();
    await expect(reconnectFault).toBeChecked();

    await expect(dialog).toContainText(/Import rejected/i);
    await expect(dialog).toContainText(/Connection stale/i);
    await expect(dialog).toContainText(/Refresh failed/i);
    await expect(
      page.getByRole("button", { name: "Resume agent" }),
    ).toBeVisible();

    await dialog.getByRole("checkbox", { name: "Simulate empty evidence inbox" }).check();
    await expect(dialog).toContainText("No bulletins in the inbox.");

    // Purchasing actions are blocked while offline/faults active (stopped + restricted)
    await dialog
      .getByRole("button", { name: "Enable autonomous purchasing" })
      .click();
    await expect(dialog.getByRole("status")).toContainText(
      /Purchasing unavailable/i,
    );

    await openToolSection(page, "Inject event");
    await dialog
      .getByRole("combobox", { name: "Event", exact: true })
      .selectOption("manual");
    await dialog
      .getByRole("combobox", { name: "Supplier", exact: true })
      .selectOption("wrapnest");
    await dialog
      .getByLabel("Reason for manual order")
      .fill("Blocked while offline");
    await dialog.getByRole("button", { name: "Preview event" }).click();
    await expect(
      dialog.getByRole("region", { name: "Event preview" }),
    ).toContainText(/Purchasing agent is stopped/i);
    await expect(
      dialog.getByRole("button", { name: "Apply event" }),
    ).toBeHidden();

    // Restore demo services keeps agent stopped until explicit buyer resume
    await dialog
      .getByRole("button", { name: "Back to operator tools" })
      .click();
    await dialog
      .getByText("Model routing and evidence", { exact: true })
      .click();
    await dialog.getByRole("button", { name: "Restore demo services" }).click();
    await expect(
      page.getByRole("button", { name: "Resume agent" }),
    ).toBeVisible();
  });
});
