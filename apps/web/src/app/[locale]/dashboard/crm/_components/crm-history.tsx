"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getRecordHistoryAction } from "@/app/actions/audit/get-record-history";
import { RecordChangeHistory } from "@/components/features/record-history/record-change-history";

/**
 * "Historia zmian" of a CRM record, read when its tab opens and kept for a
 * minute (switching tabs back and forth costs nothing).
 */
export function CrmRecordHistory({
  tableName,
  recordId,
}: {
  tableName: "crm_parties" | "crm_contacts";
  recordId: string;
}) {
  const t = useTranslations("modules.crm.ui");
  const query = useQuery({
    queryKey: ["record-history", tableName, recordId],
    queryFn: async () => {
      const result = await getRecordHistoryAction(tableName, recordId, null);
      if (!result.success) throw new Error("error" in result ? result.error : "");
      return result.data;
    },
    staleTime: 60 * 1000,
  });
  if (query.isPending) {
    return (
      <div className="grid gap-2" aria-busy="true">
        {[0, 1, 2].map((key) => (
          <div key={key} className="h-12 animate-pulse rounded-md bg-muted" />
        ))}
      </div>
    );
  }
  if (query.isError) {
    return (
      <p className="text-sm text-destructive">
        {t("card.loadError")}{" "}
        <button type="button" className="underline" onClick={() => void query.refetch()}>
          {t("card.retry")}
        </button>
      </p>
    );
  }
  return (
    <RecordChangeHistory
      key={query.dataUpdatedAt}
      tableName={tableName}
      recordId={recordId}
      initialEntries={query.data.entries}
      initialNextBefore={query.data.nextBefore}
    />
  );
}
