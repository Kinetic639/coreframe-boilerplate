"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/date-time/format";
import { getRecordHistoryAction } from "@/app/actions/audit/get-record-history";
import type { RecordHistoryEntry } from "@/server/audit/record-history";

interface RecordChangeHistoryProps {
  tableName: string;
  recordId: string;
  initialEntries: RecordHistoryEntry[];
  initialNextBefore: string | null;
}

/**
 * "Historia zmian" of one record: who changed which fields, from what to what,
 * and when, from the automatic change trail. Newest first; "Pokaż starsze"
 * loads the next page.
 */
export function RecordChangeHistory({
  tableName,
  recordId,
  initialEntries,
  initialNextBefore,
}: RecordChangeHistoryProps) {
  const t = useTranslations("recordHistory");
  const locale = useLocale();
  const [entries, setEntries] = useState(initialEntries);
  const [nextBefore, setNextBefore] = useState(initialNextBefore);
  const [pending, startTransition] = useTransition();

  const fieldLabel = (field: string) =>
    t.has(`fields.${field}`) ? t(`fields.${field}`) : field.replace(/_/g, " ");

  const loadOlder = () => {
    if (!nextBefore) return;
    startTransition(async () => {
      const result = await getRecordHistoryAction(tableName, recordId, nextBefore);
      if (!result.success) {
        toast.error(t("loadError"));
        return;
      }
      setEntries((current) => [...current, ...result.data.entries]);
      setNextBefore(result.data.nextBefore);
    });
  };

  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col divide-y rounded-lg border">
        {entries.map((entry) => (
          <li key={entry.id} className="flex flex-col gap-2 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-sm">
                <span className="font-medium">{entry.actorName ?? t("system")}</span>{" "}
                <span className="text-muted-foreground">{t(`op.${entry.op}`)}</span>
                {entry.tableName !== tableName && (
                  <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                    {t.has(`tables.${entry.tableName}`)
                      ? t(`tables.${entry.tableName}`)
                      : entry.tableName.replace(/_/g, " ")}
                  </span>
                )}
              </p>
              <time
                dateTime={entry.changedAt}
                className="text-xs tabular-nums text-muted-foreground"
              >
                {formatDateTime(entry.changedAt, locale)}
              </time>
            </div>
            {entry.changes.length > 0 && (
              <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                {entry.changes.map((change) => (
                  <div key={change.field} className="contents">
                    <dt className="truncate text-muted-foreground">{fieldLabel(change.field)}</dt>
                    <dd className="min-w-0 break-words">
                      {entry.op === "UPDATE" ? (
                        <>
                          <span className="text-muted-foreground line-through">
                            {change.from ?? t("emptyValue")}
                          </span>{" "}
                          <span aria-hidden>→</span>
                          <span className="sr-only">{t("changedTo")}</span>{" "}
                          <span>{change.to ?? t("emptyValue")}</span>
                        </>
                      ) : (
                        (change.to ?? change.from ?? t("emptyValue"))
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ol>
      {nextBefore && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={loadOlder}
          disabled={pending}
        >
          {pending ? t("loading") : t("loadOlder")}
        </Button>
      )}
    </div>
  );
}
