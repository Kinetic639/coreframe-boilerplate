"use client";

import { useCallback } from "react";
import { useLocale } from "next-intl";
import { getPathname } from "@/i18n/navigation";
import { useMemberProfileSlugs } from "@/hooks/queries/mentions";
import { personProfileRoute } from "@/lib/object-links";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";

/**
 * Turns a person's profile link into the address the browser should open: the
 * member's slug instead of their user id, in the viewer's language
 * (/pl: /dashboard/organizacja/profil-publiczny/czlonkowie/jan-kowalski), so a
 * click lands on the profile without any redirect. Other links pass through.
 */
export function usePersonProfileHref() {
  const locale = useLocale();
  const orgId = useAppStoreV2((s) => s.activeOrgId);
  const { data: slugs } = useMemberProfileSlugs(orgId);

  return useCallback(
    <T extends string | null | undefined>(href: T): T | string => {
      const route = href ? personProfileRoute(href) : null;
      if (!route) return href;
      const { memberId } = route.params;
      return getPathname({
        locale,
        href: { ...route, params: { memberId: slugs?.get(memberId) ?? memberId } },
      });
    },
    [locale, slugs]
  );
}
