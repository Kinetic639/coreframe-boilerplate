"use client";

import * as React from "react";

const PlatformAdminsContext = React.createContext<ReadonlySet<string> | null>(null);

/**
 * Who is an Ambra (platform) administrator. The layout loads the list once on
 * the server (a handful of ids) and every avatar below asks it whether to show
 * the Ambra badge. Without the provider nobody gets a badge.
 */
export function PlatformAdminsProvider({
  userIds,
  children,
}: {
  userIds: readonly string[];
  children: React.ReactNode;
}) {
  const key = userIds.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the joined ids are the identity
  const value = React.useMemo(() => new Set(userIds), [key]);
  return <PlatformAdminsContext.Provider value={value}>{children}</PlatformAdminsContext.Provider>;
}

/** Whether this user is an Ambra administrator (false without a user or a provider) */
export function useIsPlatformAdmin(userId: string | null | undefined): boolean {
  const admins = React.useContext(PlatformAdminsContext);
  return !!userId && !!admins?.has(userId);
}
