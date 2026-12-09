"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { listCrmPartiesForDataViewAction } from "@/app/actions/crm";
import type { CrmPartyListRow } from "@/server/services/crm-parties.service";
import { cn } from "@/lib/utils";

export type PickedParty = Pick<
  CrmPartyListRow,
  "id" | "display_name" | "counterparty_number" | "tax_id"
>;

/**
 * A counterparty found by name, NIP or number: the field and the first
 * matches under it (active ones), searched as the person types.
 */
export function PartyPicker({
  orgId,
  value,
  onChange,
  exclude = [],
  autoFocus,
  id,
  headsOnly = false,
}: {
  orgId: string;
  value: PickedParty | null;
  onChange: (party: PickedParty | null) => void;
  /** Counterparties already chosen (shown, but not offered again). */
  exclude?: string[];
  autoFocus?: boolean;
  id?: string;
  /** Only counterparties that are not someone's branch (head office candidates). */
  headsOnly?: boolean;
}) {
  const t = useTranslations("modules.crm.ui");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<PickedParty[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      const result = await listCrmPartiesForDataViewAction(
        {
          search: query.trim().slice(0, 100),
          page: 1,
          pageSize: 8,
          sort: { field: "display_name", direction: "asc" },
          filters: { status: ["active", "inactive"] },
        },
        orgId
      );
      if (!live) return;
      setLoading(false);
      const found = result.success ? result.data.rows : [];
      setRows(headsOnly ? found.filter((row) => !row.parent_party_id) : found);
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, orgId, open, headsOnly]);

  if (value) {
    return (
      <div className="flex h-9 items-center gap-2 rounded-md border bg-background px-3 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium">{value.display_name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {value.tax_id ? `NIP ${value.tax_id}` : `#${value.counterparty_number}`}
        </span>
        <button
          type="button"
          className="shrink-0 text-xs text-primary hover:underline"
          onClick={() => {
            onChange(null);
            setOpen(true);
          }}
        >
          {t("picker.change")}
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        id={id}
        autoFocus={autoFocus}
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        placeholder={t("picker.placeholder")}
        className="pl-8"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
      />
      {open ? (
        <ul
          role="listbox"
          aria-busy={loading}
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {rows.length ? (
            rows.map((row) => {
              const taken = exclude.includes(row.id);
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    disabled={taken}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      onChange(row);
                      setQuery("");
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{row.display_name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {row.tax_id ? `NIP ${row.tax_id}` : `#${row.counterparty_number}`}
                    </span>
                    {taken ? <Check className="size-3.5 text-muted-foreground" /> : null}
                  </button>
                </li>
              );
            })
          ) : (
            <li className="px-2 py-3 text-center text-xs text-muted-foreground">
              {loading ? t("card.loading") : t("card.noResults")}
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
