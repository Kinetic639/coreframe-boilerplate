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
    autolink: vi.fn().mockResolvedValue({ success: true, data: 0 }),
    importBranchBook: vi.fn().mockResolvedValue({ success: true, data: { rows: [] } }),
    markContact: vi.fn().mockResolvedValue({ success: true, data: true }),
    branchCard: vi.fn().mockResolvedValue({ success: true, data: null }),
    createRequests: vi.fn().mockResolvedValue({ success: true, data: [] }),
    setRequestStatus: vi.fn().mockResolvedValue({ success: true, data: null }),
    listRequests: vi.fn().mockResolvedValue({
      success: true,
      data: [{ id: "r1", created_by: "user-1", lines: [] }],
    }),
  },
}));

import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { GroupStockService } from "@/server/services/group-stock.service";
import {
  komboBranchCardAction,
  komboCreateRequestsAction,
  komboRequestsAction,
  komboSetRequestStatusAction,
  komboImportAddRowsAction,
  komboImportBranchBookAction,
  komboImportFinishAction,
  komboMarkContactAction,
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

  it("links new warehouses to their branches after a finished import", async () => {
    ctx(["kombo.import"]);
    const id = "11111111-1111-4111-8111-111111111111";
    await komboImportFinishAction({ importId: id });
    expect(GroupStockService.autolink).toHaveBeenCalledWith(expect.anything(), "org-1");
  });

  it("imports the branch book only with kombo.manage", async () => {
    const book = {
      headName: "Grupa (centrala)",
      rows: [
        {
          row: 2,
          location: "Poznań, Lipowa VW/Seat",
          unit_code: "31",
          dealer_code: "VWO_9030",
          warehouses: ["Magazyn 110 (części) 31 VWO_9030"],
          address: {
            street: "ul. Lipowa",
            building_number: "11",
            postal_code: "00-000",
            city: "Poznań",
          },
          phone: null,
          email: "czesci@example.com",
          contact: "Piotr Demo",
          notes: null,
        },
      ],
    };
    ctx(["kombo.read", "kombo.import"]);
    expect(await komboImportBranchBookAction(book)).toEqual({
      success: false,
      error: "unauthorized",
    });
    ctx(["kombo.manage"]);
    expect((await komboImportBranchBookAction(book)).success).toBe(true);
    expect(GroupStockService.importBranchBook).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      "Grupa (centrala)",
      book.rows
    );
    expect(await komboImportBranchBookAction({ headName: "G", rows: [] })).toEqual({
      success: false,
      error: "invalid_input",
    });
  });

  it("marks a contact with kombo.import and reads the branch card with kombo.read", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    ctx(["kombo.read"]);
    expect(await komboMarkContactAction({ linkId: id, action: "verify" })).toEqual({
      success: false,
      error: "unauthorized",
    });
    expect((await komboBranchCardAction({ partyId: id })).success).toBe(true);
    ctx(["kombo.import"]);
    await komboMarkContactAction({ linkId: id, action: "report", reason: "nie pracuje" });
    expect(GroupStockService.markContact).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      id,
      "report",
      "nie pracuje"
    );
    expect(await komboMarkContactAction({ linkId: id, action: "delete" })).toEqual({
      success: false,
      error: "invalid_input",
    });
  });

  it("saves requests with kombo.import and validates them", async () => {
    const request = {
      party_id: null,
      location: "Gdańsk, Stoczniowa Seat",
      party_contact_id: null,
      to: ["czesci.gdansk@example.com"],
      subject: "Prośba",
      order_ref: null,
      remind_days: 2,
      lines: [
        {
          part_number: "XN2270388BJ",
          part_name: "Uszczelka drzwi",
          qty: 1,
          warehouse_id: null,
          warehouse: "Magazyn 510 (części) 45 Seat_9091",
          doc_number: "PZ(510)/1927/25/4550",
          doc_date: "2025-11-07",
          days: 406,
          value: 3467.68,
          blocks: true,
        },
      ],
    };
    ctx(["kombo.read"]);
    expect(await komboCreateRequestsAction({ requests: [request] })).toEqual({
      success: false,
      error: "unauthorized",
    });
    ctx(["kombo.import"]);
    await komboCreateRequestsAction({ requests: [request] });
    expect(GroupStockService.createRequests).toHaveBeenCalledWith(expect.anything(), "org-1", [
      request,
    ]);
    for (const bad of [
      { ...request, to: ["nie-adres"] },
      { ...request, lines: [] },
      { ...request, lines: [{ ...request.lines[0], qty: 0 }] },
    ])
      expect(await komboCreateRequestsAction({ requests: [bad] })).toEqual({
        success: false,
        error: "invalid_input",
      });
  });

  it("moves a request's status with kombo.import and lists them with kombo.read", async () => {
    const id = "33333333-3333-4333-8333-333333333333";
    ctx(["kombo.read"]);
    expect(await komboSetRequestStatusAction({ requestId: id, status: "received" })).toEqual({
      success: false,
      error: "unauthorized",
    });
    vi.mocked(GroupStockService.userNames).mockResolvedValueOnce({ "user-1": "Anna Demo" });
    const list = await komboRequestsAction();
    expect(list).toEqual({
      success: true,
      data: [{ id: "r1", created_by: "user-1", lines: [], created_by_name: "Anna Demo" }],
    });
    ctx(["kombo.import"]);
    await komboSetRequestStatusAction({ requestId: id, status: "received", note: "MM+ 11.12" });
    expect(GroupStockService.setRequestStatus).toHaveBeenCalledWith(expect.anything(), "org-1", {
      requestId: id,
      status: "received",
      note: "MM+ 11.12",
    });
    expect(await komboSetRequestStatusAction({ requestId: id, status: "lost" })).toEqual({
      success: false,
      error: "invalid_input",
    });
  });
});
