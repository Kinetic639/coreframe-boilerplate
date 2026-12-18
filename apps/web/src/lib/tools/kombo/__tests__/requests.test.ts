/**
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import {
  buildRequestMail,
  groupRequestItems,
  mailtoHref,
  parseEmails,
  requestDisplayStatus,
  type RequestItem,
} from "../requests";
import type { GroupStockLot } from "../types";

function lot(over: Partial<GroupStockLot>): GroupStockLot {
  return {
    warehouse_id: "w1",
    warehouse: "Magazyn 510 (części) 45 Seat_9091",
    warehouse_code: "510",
    warehouse_kind: "części",
    location: "Gdańsk, Stoczniowa Seat",
    party_id: "p1",
    is_own: false,
    doc_number: "PZ(510)/1927/25/4550",
    doc_date: "2025-11-07",
    qty: 2,
    value: 3467.68,
    days: 406,
    qty_available: 2,
    blocks: true,
    ...over,
  };
}

const items: RequestItem[] = [
  { number: "XN2270388BJ", name: "Uszczelka drzwi", qty: 1, lot: lot({}) },
  {
    number: "XD5271788BJ",
    name: "Dywaniki",
    qty: 3,
    lot: lot({ party_id: "p2", location: "Warszawa, Kasztanowa", blocks: false, days: 47 }),
  },
  { number: "XS3810295A", name: null, qty: 1, lot: lot({ doc_number: "PZ/2" }) },
  {
    number: "XA5847786D",
    name: null,
    qty: 1,
    lot: lot({ party_id: null, location: "Lublin, Kwiatowa" }),
  },
];

describe("groupRequestItems", () => {
  it("makes one group per branch, by party or by location", () => {
    const groups = groupRequestItems(items);
    expect(groups.map((g) => [g.key, g.location, g.items.length])).toEqual([
      ["p1", "Gdańsk, Stoczniowa Seat", 2],
      ["p2", "Warszawa, Kasztanowa", 1],
      ["loc:Lublin, Kwiatowa", "Lublin, Kwiatowa", 1],
    ]);
  });
});

describe("buildRequestMail", () => {
  it("lists the lines with lot, age and our branch", () => {
    const [g] = groupRequestItems(items);
    const mail = buildRequestMail(g, {
      ourLocation: "Poznań, Lipowa VW/Seat",
      orderRef: "ZW/115/26/0042",
      signature: "Anna Demo",
    });
    expect(mail.subject).toBe("Prośba o przesunięcie: XN2270388BJ +1 – Poznań, Lipowa VW/Seat");
    expect(mail.body).toContain("AutoStacja odrzuca nasze zamówienie");
    expect(mail.body).toContain("(Poznań, Lipowa VW/Seat), do zlecenia ZW/115/26/0042:");
    expect(mail.body).toContain("XN2270388BJ  Uszczelka drzwi  1 szt.");
    expect(mail.body).toContain(
      "(mag. 510 · części, partia PZ(510)/1927/25/4550 z 07.11.2025, zalega 406 dni)"
    );
    expect(mail.body).toContain("XS3810295A  1 szt.");
    expect(mail.body.endsWith("Z góry dziękujemy.\nAnna Demo")).toBe(true);
  });

  it("words it softer when nothing blocks the order", () => {
    const g = groupRequestItems(items)[1];
    const mail = buildRequestMail(g, { ourLocation: null, orderRef: null, signature: null });
    expect(mail.subject).toBe("Prośba o przesunięcie: XD5271788BJ");
    expect(mail.body).toContain("U Państwa leżą poniższe części");
    expect(mail.body).toContain("na nasz oddział:");
  });
});

describe("mail helpers", () => {
  it("parses typed addresses and builds a mailto link", () => {
    expect(parseEmails("a@b.pl; c@d.pl, zly , a@b.pl")).toEqual(["a@b.pl", "c@d.pl"]);
    expect(mailtoHref(["a@b.pl", "c@d.pl"], "Temat ą", "Linia 1\nLinia 2")).toBe(
      "mailto:a@b.pl,c@d.pl?subject=Temat%20%C4%85&body=Linia%201%0ALinia%202"
    );
  });

  it("shows a sent request past its reminder as without an answer", () => {
    expect(requestDisplayStatus({ status: "sent", remind_on: "2026-12-18" }, "2026-12-18")).toBe(
      "overdue"
    );
    expect(requestDisplayStatus({ status: "sent", remind_on: "2026-12-20" }, "2026-12-18")).toBe(
      "sent"
    );
    expect(
      requestDisplayStatus({ status: "confirmed", remind_on: "2026-12-01" }, "2026-12-18")
    ).toBe("confirmed");
  });
});
