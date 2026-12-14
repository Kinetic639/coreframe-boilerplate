import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { GuidedCountScreen } from "../index";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import type { EnrichedCountLine, GuidedCountSessionInfo } from "../types";

vi.mock("@/app/actions/warehouse/inventory/count-sessions", () => ({
  updateInventoryCountLineAction: vi.fn(),
  updateInventoryCountSessionStatusAction: vi.fn(),
  getInventoryCountSessionAction: vi.fn(),
  resolveCountCodeAction: vi.fn(),
  addUnexpectedCountLineAction: vi.fn(),
}));

vi.mock("@/app/actions/warehouse/inventory", () => ({
  registerInventoryItemImageAction: vi.fn(),
}));

// No camera in tests: the scanner's text field is used instead.
vi.mock("@/components/qr/qr-camera-scanner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/qr/qr-camera-scanner")>();
  return { ...actual, QrCameraScanner: () => null };
});

vi.mock("@/app/actions/qr/assign", () => ({
  getQrCodeByTokenAction: vi.fn(),
}));

vi.mock("react-toastify", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => {
    if (values) return `${key}:${JSON.stringify(values)}`;
    return key;
  },
}));

const pushMock = vi.fn();
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

import {
  addUnexpectedCountLineAction,
  resolveCountCodeAction,
  updateInventoryCountLineAction,
} from "@/app/actions/warehouse/inventory/count-sessions";

function makeWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  }
  return Wrapper;
}

function makeLine(overrides: Partial<EnrichedCountLine> = {}): EnrichedCountLine {
  return {
    id: "line-1",
    count_session_id: "session-1",
    sequence_no: 1,
    variant_id: "variant-1",
    location_id: "loc-1",
    lot_id: null,
    serial_id: null,
    expected_quantity: 10,
    counted_quantity: null,
    variance_quantity: null,
    unit_id: "unit-1",
    status: "pending",
    source: "generated",
    reason_code: null,
    note: null,
    counted_by: null,
    counted_at: null,
    sku: "SKU-1",
    productName: "Widget",
    unitCode: "pcs",
    locationCode: "A-01",
    locationName: "Aisle A, Shelf 1",
    ...overrides,
  };
}

const SESSION: GuidedCountSessionInfo = {
  id: "session-1",
  status: "counting",
  scope: {
    count_type: "location",
    show_expected_quantity: true,
    require_reason_for_variance: true,
  },
};

const LOCATIONS = [{ id: "loc-1", code: "A-01", name: "Aisle A, Shelf 1" }];

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("GuidedCountScreen", () => {
  it("renders the current line's SKU and name", () => {
    render(
      <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
      { wrapper: makeWrapper() }
    );
    expect(screen.getByText("SKU-1")).toBeInTheDocument();
    expect(screen.getByText("Widget")).toBeInTheDocument();
  });

  it("renders the empty state when there are no lines", () => {
    render(<GuidedCountScreen session={SESSION} initialLines={[]} locations={LOCATIONS} />, {
      wrapper: makeWrapper(),
    });
    expect(screen.getByText("emptySessionTitle")).toBeInTheDocument();
  });

  it("opens the reason modal when saving a variance without a reason (require_reason_for_variance)", async () => {
    render(
      <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
      { wrapper: makeWrapper() }
    );

    const input = screen.getByPlaceholderText("quantityPlaceholder");
    await userEvent.clear(input);
    await userEvent.type(input, "5");

    await userEvent.click(screen.getByText("saveAndNext"));

    expect(screen.getByText("reasonRequiredTitle")).toBeInTheDocument();
    expect(updateInventoryCountLineAction).not.toHaveBeenCalled();
  });

  it("saves directly without a reason modal when counted quantity matches expected", async () => {
    vi.mocked(updateInventoryCountLineAction).mockResolvedValue({
      success: true,
      data: { id: "line-1" } as never,
    });

    render(
      <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
      { wrapper: makeWrapper() }
    );

    const input = screen.getByPlaceholderText("quantityPlaceholder");
    await userEvent.clear(input);
    await userEvent.type(input, "10");

    await userEvent.click(screen.getByText("saveAndNext"));

    await waitFor(() => {
      expect(updateInventoryCountLineAction).toHaveBeenCalledWith(
        expect.objectContaining({ id: "line-1", counted_quantity: 10, status: "counted" })
      );
    });
  });

  it("regression: progress tracker updates immediately after a save, without remounting", async () => {
    vi.mocked(updateInventoryCountLineAction).mockResolvedValue({
      success: true,
      data: { id: "line-1" } as never,
    });

    render(
      <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
      { wrapper: makeWrapper() }
    );

    // Before saving: 0/1 counted.
    expect(screen.getByText('progress:{"percent":0,"counted":0,"total":1}')).toBeInTheDocument();

    const input = screen.getByPlaceholderText("quantityPlaceholder");
    await userEvent.clear(input);
    await userEvent.type(input, "10");
    await userEvent.click(screen.getByText("saveAndNext"));

    // After the mutation's optimistic patch lands in the query cache this
    // screen subscribes to, the progress bar reflects it without a reload —
    // this is the regression test for the "doesn't update until refresh" bug.
    await waitFor(() => {
      expect(
        screen.getByText('progress:{"percent":100,"counted":1,"total":1}')
      ).toBeInTheDocument();
    });
  });

  describe("scanning any code", () => {
    const TWO_LINES = [
      makeLine(),
      makeLine({
        id: "line-2",
        sequence_no: 2,
        variant_id: "variant-2",
        sku: "SKU-2",
        productName: "Gadget",
      }),
    ];

    async function scan(code: string) {
      await userEvent.click(screen.getByTitle("scanItem"));
      await userEvent.type(screen.getByTestId("count-code-input"), code);
      await userEvent.click(screen.getByText("scanCodeSubmit"));
    }

    it("jumps to the line of a scanned item", async () => {
      vi.mocked(resolveCountCodeAction).mockResolvedValue({
        success: true,
        data: {
          kind: "variant",
          variants: [
            {
              variant_id: "variant-2",
              sku: "SKU-2",
              productName: "Gadget",
              unit_id: "unit-1",
              line_ids: ["line-2"],
            },
          ],
        },
      } as never);
      render(
        <GuidedCountScreen session={SESSION} initialLines={TWO_LINES} locations={LOCATIONS} />,
        { wrapper: makeWrapper() }
      );

      await scan("5901234123457");

      expect(resolveCountCodeAction).toHaveBeenCalledWith({
        count_session_id: "session-1",
        code: "5901234123457",
      });
      await waitFor(() => {
        expect(screen.queryByTestId("count-code-input")).not.toBeInTheDocument();
      });
      expect(screen.getByRole("heading", { name: "Gadget" })).toBeInTheDocument();
    });

    it("keeps the scanner open with a message for an unknown code", async () => {
      vi.mocked(resolveCountCodeAction).mockResolvedValue({
        success: true,
        data: { kind: "unknown" },
      } as never);
      render(
        <GuidedCountScreen session={SESSION} initialLines={TWO_LINES} locations={LOCATIONS} />,
        { wrapper: makeWrapper() }
      );

      await scan("NOPE");

      await waitFor(() => {
        expect(screen.getByTestId("count-code-message")).toHaveTextContent(
          'scanUnknownCode:{"code":"NOPE"}'
        );
      });
      expect(screen.getByTestId("count-code-input")).toBeInTheDocument();
    });

    it("offers an item not on the list to be added as found here", async () => {
      vi.mocked(resolveCountCodeAction).mockResolvedValue({
        success: true,
        data: {
          kind: "variant",
          variants: [
            {
              variant_id: "variant-9",
              sku: "SKU-9",
              productName: "Stray",
              unit_id: "unit-1",
              line_ids: [],
            },
          ],
        },
      } as never);
      vi.mocked(addUnexpectedCountLineAction).mockResolvedValue({
        success: true,
        data: { id: "line-9" },
      } as never);
      render(
        <GuidedCountScreen session={SESSION} initialLines={TWO_LINES} locations={LOCATIONS} />,
        { wrapper: makeWrapper() }
      );

      await scan("SKU-9");
      await waitFor(() => expect(screen.getByText("foundItemTitle")).toBeInTheDocument());
      await userEvent.click(screen.getByText("foundItemAdd"));

      await waitFor(() => {
        expect(addUnexpectedCountLineAction).toHaveBeenCalledWith({
          count_session_id: "session-1",
          variant_id: "variant-9",
          unit_id: "unit-1",
          location_id: "loc-1",
          counted_quantity: 1,
          note: null,
        });
      });
    });
  });

  describe("editing the item while counting", () => {
    const LINE = makeLine({ productId: "product-1", imageUrl: null });

    it("lets a user who may change products add a photo and open the product form", async () => {
      useAppStoreV2.setState({ activeOrgId: "org-1" });
      render(
        <GuidedCountScreen
          session={SESSION}
          initialLines={[LINE]}
          locations={LOCATIONS}
          canEditProduct
          productEditPathTemplate="/pl/towary/__PRODUCT_ID__/edycja?wroc=%2Fpl%2Fliczenie"
        />,
        { wrapper: makeWrapper() }
      );

      expect(screen.getByTestId("count-add-photo")).toBeEnabled();
      await userEvent.click(screen.getByText("details"));
      expect(screen.getByTestId("count-edit-product")).toHaveAttribute(
        "href",
        "/pl/towary/product-1/edycja?wroc=%2Fpl%2Fliczenie"
      );
    });

    it("shows neither for a user who may not change products", async () => {
      render(<GuidedCountScreen session={SESSION} initialLines={[LINE]} locations={LOCATIONS} />, {
        wrapper: makeWrapper(),
      });

      expect(screen.getByTestId("count-add-photo")).toBeDisabled();
      await userEvent.click(screen.getByText("details"));
      expect(screen.queryByTestId("count-edit-product")).not.toBeInTheDocument();
    });
  });

  describe("saves without a connection", () => {
    async function countTen() {
      const input = screen.getByPlaceholderText("quantityPlaceholder");
      await userEvent.clear(input);
      await userEvent.type(input, "10");
      await userEvent.click(screen.getByText("saveAndNext"));
    }

    it("keeps a save on the device when the server cannot be reached and sends it when back online", async () => {
      vi.mocked(updateInventoryCountLineAction).mockRejectedValueOnce(
        new TypeError("Failed to fetch")
      );

      render(
        <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
        { wrapper: makeWrapper() }
      );
      await countTen();

      // Still shown as counted, kept on the device, and the counter is told.
      await waitFor(() => {
        expect(screen.getByTestId("count-save-queue")).toHaveTextContent(
          'saveQueuePending:{"count":1}'
        );
      });
      expect(
        screen.getByText('progress:{"percent":100,"counted":1,"total":1}')
      ).toBeInTheDocument();
      const stored = JSON.parse(window.localStorage.getItem("ambra:count-queue:session-1")!);
      expect(stored).toEqual([
        expect.objectContaining({
          lineId: "line-1",
          patch: expect.objectContaining({ counted_quantity: 10, status: "counted" }),
        }),
      ]);

      // The connection comes back: the save goes out and leaves the device.
      vi.mocked(updateInventoryCountLineAction).mockResolvedValueOnce({
        success: true,
        data: { id: "line-1" } as never,
      });
      window.dispatchEvent(new Event("online"));

      await waitFor(() => {
        expect(screen.queryByTestId("count-save-queue")).not.toBeInTheDocument();
      });
      expect(updateInventoryCountLineAction).toHaveBeenCalledTimes(2);
      expect(window.localStorage.getItem("ambra:count-queue:session-1")).toBeNull();
    });

    it("sends saves left on the device by an earlier visit", async () => {
      window.localStorage.setItem(
        "ambra:count-queue:session-1",
        JSON.stringify([
          {
            lineId: "line-1",
            patch: { counted_quantity: 10, status: "counted" },
            version: 1,
            queuedAt: "2026-12-14T07:00:00.000Z",
          },
        ])
      );
      vi.mocked(updateInventoryCountLineAction).mockResolvedValue({
        success: true,
        data: { id: "line-1" } as never,
      });

      render(
        <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
        { wrapper: makeWrapper() }
      );

      await waitFor(() => {
        expect(updateInventoryCountLineAction).toHaveBeenCalledWith(
          expect.objectContaining({ id: "line-1", counted_quantity: 10, status: "counted" })
        );
      });
      await waitFor(() => {
        expect(window.localStorage.getItem("ambra:count-queue:session-1")).toBeNull();
      });
    });

    it("drops a save the server refuses and tells the counter", async () => {
      const { toast } = await import("react-toastify");
      vi.mocked(updateInventoryCountLineAction).mockResolvedValue({
        success: false,
        error: "Inventory count session is approved and can no longer be changed",
      });

      render(
        <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
        { wrapper: makeWrapper() }
      );
      await countTen();

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Inventory count session is approved and can no longer be changed"
        );
      });
      expect(window.localStorage.getItem("ambra:count-queue:session-1")).toBeNull();
    });

    it("does not finish the count while saves are still waiting", async () => {
      const { toast } = await import("react-toastify");
      vi.mocked(updateInventoryCountLineAction).mockRejectedValue(new TypeError("Failed to fetch"));

      render(
        <GuidedCountScreen session={SESSION} initialLines={[makeLine()]} locations={LOCATIONS} />,
        { wrapper: makeWrapper() }
      );
      await countTen();
      await waitFor(() => {
        expect(screen.getByTestId("count-save-queue")).toBeInTheDocument();
      });

      await userEvent.click(screen.getByText("finishAndSubmit"));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("finishBlockedPending");
      });
      expect(pushMock).not.toHaveBeenCalled();
    });
  });
});
