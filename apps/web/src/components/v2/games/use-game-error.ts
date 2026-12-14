"use client";

import { useTranslations } from "next-intl";
import { toast } from "react-toastify";

/** Shows a game action's error code as a toast */
export function useGameErrorToast() {
  const t = useTranslations("games");
  return (error: unknown) => {
    const code = error instanceof Error ? error.message : "failed";
    toast.error(t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.failed"));
  };
}
