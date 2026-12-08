import { test, expect } from "../fixtures";

/**
 * The planning calendar, read-only: the specs change only the view, the date
 * and the search box, so they leave the test account's data as it was.
 */
test.describe("Planning calendar", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/dashboard/planowanie");
    await expect(page.getByRole("searchbox", { name: "Szukaj w kalendarzu" })).toBeVisible({
      timeout: 30_000,
    });
  });

  test("keyboard shortcuts switch the view and keep it in the address", async ({ page }) => {
    await page.locator("body").press("w");
    await expect(page).toHaveURL(/[?&]widok=week/);

    await page.locator("body").press("d");
    await expect(page).toHaveURL(/[?&]widok=day/);

    await page.locator("body").press("m");
    await expect(page).toHaveURL(/[?&]widok=month/);
  });

  test("a reload opens the same view and date", async ({ page }) => {
    await page.locator("body").press("w");
    await page.locator("body").press("j");
    await expect(page).toHaveURL(/[?&]widok=week/);
    const before = new URL(page.url()).searchParams.get("data");
    expect(before).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await page.reload();
    await expect(page.getByRole("searchbox", { name: "Szukaj w kalendarzu" })).toBeVisible({
      timeout: 30_000,
    });
    const after = new URL(page.url());
    expect(after.searchParams.get("widok")).toBe("week");
    expect(after.searchParams.get("data")).toBe(before);
  });

  test("the week view shades the hours outside working time", async ({ page, isMobile }) => {
    test.skip(isMobile === true, "the week grid is a desktop layout");
    await page.locator("body").press("w");
    await expect(page.getByTestId("off-hours").first()).toBeAttached();
  });

  test("typing in search does not trigger view shortcuts", async ({ page }) => {
    await page.locator("body").press("m");
    await expect(page).toHaveURL(/[?&]widok=month/);

    const search = page.getByRole("searchbox", { name: "Szukaj w kalendarzu" });
    await search.fill("wdm");
    await expect(page).toHaveURL(/[?&]widok=month/);

    await page.getByRole("button", { name: "Wyczyść wyszukiwanie" }).click();
    await expect(search).toHaveValue("");
  });
});
