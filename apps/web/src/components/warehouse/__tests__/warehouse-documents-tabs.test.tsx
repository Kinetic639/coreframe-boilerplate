import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

let pathname = "/dashboard/warehouse/inventory/movements";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => pathname,
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { WarehouseDocumentsTabs } from "../warehouse-documents-tabs";

describe("WarehouseDocumentsTabs", () => {
  it("links the three document lists and marks the open one", () => {
    pathname = "/dashboard/warehouse/internal-orders";
    render(<WarehouseDocumentsTabs />);

    expect(screen.getByRole("link", { name: "movements" })).toHaveAttribute(
      "href",
      "/dashboard/warehouse/inventory/movements"
    );
    expect(screen.getByRole("link", { name: "reservations" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "internalOrders" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });
});
