import "server-only";
import { getTranslations } from "next-intl/server";

/**
 * The labels a warehouse document list hands to the data table: the shared
 * ones (close, loading, errors...) and its own columns as `column_<id>`.
 */
export async function documentListLabels(
  list: "reservations" | "blocks" | "internalOrders",
  locale: string
) {
  const t = await getTranslations("modules.warehouse.documentLists");
  const columns = t.raw(`${list}.columns`) as Record<string, string>;
  return {
    locale,
    close: t("close"),
    notFound: t("notFound"),
    loadError: t("loadError"),
    retry: t("retry"),
    loading: t("loading"),
    countSuffix: "",
    emptyFiltered: t("emptyFiltered"),
    search: t(`${list}.search`),
    ...Object.fromEntries(Object.entries(columns).map(([id, label]) => [`column_${id}`, label])),
  } as Record<string, string>;
}
