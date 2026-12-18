/**
 * @vitest-environment node
 *
 * Tests: app/actions/tools/kombo.ts (permission gate and input validation)
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/supabase/server", () => ({ createClient: vi.fn().mockResolvedValue({}) }));
vi.mock("@/server/loaders/v2/load-dashboard-context.v2", () => ({
  loadDashboardContextV2: vi.fn(),
}));
vi.mock("@/server/services/group-stock.service", () => ({
  GroupStockService: {
    beginImport: vi.fn().mockResolvedValue({ success: true, data: { status: "started" } }),
    addRows: vi.fn().mockResolvedValue({ success: true, data: 1 }),
    finishImport: vi.fn().mockResolvedValue({ success: true, data: { status: "done" } }),
    abortImport: vi.fn().mockResolvedValue({ success: true, data: null }),
    search: vi.fn().mockResolvedValue({ success: true, data: { items: [] } }),
    listImports: vi.fn().mockResolvedValue({ success: true, data: [] }),
    listWarehouses: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getSettings: vi.fn().mockResolvedValue({ success: true, data: {} }),
    userNames: vi.fn().mockResolvedValue({}),
    warehouseTotals: vi.fn().mockResolvedValue({ success: true, data: {} }),
    saveSettings: vi.fn().mockResolvedValue({ success: true, data: {} }),
    updateWarehouse: vi.fn().mockResolvedValue({ success: true, data: {} }),
  },
}));

import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { GroupStockService } from "@/server/services/group-stock.service";
import {
  komboImportAddRowsAction,
  komboImportBeginAction,
  komboOverviewAction,
  komboSaveSettingsAction,
  komboSearchAction,
  komboUpdateWarehouseAction,
} from "../kombo";

function ctx(allow: string[]) {
  vi.mocked(loadDashboardContextV2).mockResolvedValue({
    app: { activeOrgId: "org-1" },
    user: { user: { id: "user-1" }, permissionSnapshot: { allow, deny: [] } },
  } as never);
}

const SHA = "a".repeat(64);
const ROW = {
  l: "Gdańsk, Stoczniowa Seat",
  n: "XN2270388BJ",
  nm: "Uszczelka drzwi",
  d: "PZ(510)/1927/25/4550",
  dd: "2025-11-07",
  q: 2,
  v: 3467.68,
  dz: 406,
  m: "Magazyn 510 (części) 45 Seat_9091",
  a: "1",
  qa: 0,
  g: "CZ_VW_PC",
};

beforeEach(() => vi.clearAllMocks());

describe("kombo actions", () => {
  it("searches with kombo.read in the active organization", async () => {
    ctx(["kombo.read"]);
    const r = await komboSearchAction({ numbers: ["XN2270388BJ"] });
    expect(r.success).toBe(true);
    expect(GroupStockService.search).toHaveBeenCalledWith(expect.anything(), "org-1", [
      "XN2270388BJ",
    ]);
  });

  it("refuses without the permission", async () => {
    ctx([]);
    expect(await komboSearchAction({ numbers: ["X1"] })).toEqual({
      success: false,
      error: "unauthorized",
    });
    ctx(["kombo.read"]);
    expect(
      await komboImportBeginAction({
        fileName: "a.xlsx",
        sha256: SHA,
        dataDate: "2026-12-18",
        rows: 1,
      })
    ).toEqual({
      success: false,
      error: "unauthorized",
    });
    expect(await komboSaveSettingsAction({ reject_min_days: 200 })).toEqual({
      success: false,
      error: "unauthorized",
    });
    expect(GroupStockService.beginImport).not.toHaveBeenCalled();
    expect(GroupStockService.saveSettings).not.toHaveBeenCalled();
  });

  it("starts an import with kombo.import", async () => {
    ctx(["kombo.read", "kombo.import"]);
    const r = await komboImportBeginAction({
      fileName: "NDC.xlsx",
      sha256: SHA,
      dataDate: "2026-12-18",
      rows: 9067,
    });
    expect(r.success).toBe(true);
  });

  it("validates input", async () => {
    ctx(["kombo.read", "kombo.import", "kombo.manage"]);
    const bad = { success: false, error: "invalid_input" };
    expect(
      await komboImportBeginAction({
        fileName: "a",
        sha256: "xyz",
        dataDate: "2026-12-18",
        rows: 1,
      })
    ).toEqual(bad);
    expect(await komboImportAddRowsAction({ importId: "not-a-uuid", rows: [ROW] })).toEqual(bad);
    expect(
      await komboImportAddRowsAction({
        importId: "00000000-0000-4000-8000-000000000000",
        rows: [{ ...ROW, q: "dwa" }],
      })
    ).toEqual(bad);
    expect(await komboSearchAction({ numbers: [] })).toEqual(bad);
    expect(await komboSaveSettingsAction({ value_basis: "everything" })).toEqual(bad);
    expect(
      await komboUpdateWarehouseAction({ warehouseId: "x", changes: { is_own: true } })
    ).toEqual(bad);
  });

  it("sends a valid chunk of rows", async () => {
    ctx(["kombo.import"]);
    const r = await komboImportAddRowsAction({
      importId: "00000000-0000-4000-8000-000000000000",
      rows: [ROW],
    });
    expect(r).toEqual({ success: true, data: 1 });
  });

  it("returns imports, warehouses and settings together", async () => {
    ctx(["kombo.read"]);
    const r = await komboOverviewAction();
    expect(r).toEqual({ success: true, data: { imports: [], warehouses: [], settings: {} } });
  });
});
