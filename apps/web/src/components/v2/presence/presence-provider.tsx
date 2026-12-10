"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/utils/supabase/client";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { useUserStoreV2 } from "@/lib/stores/v2/user-store";
import {
  IDLE_AFTER_MS,
  OFFLINE_STATUS,
  resolveStatus,
  type PersonStatus,
  type PresenceMeta,
  type StatusInput,
  type UserStatusRecord,
} from "@/lib/presence/status";

/** Input closer than this to the last report is not reported again */
const ACTIVITY_THROTTLE_MS = 5_000;
/** How often idleness and expired statuses are re-checked */
const TICK_MS = 30_000;

interface PresenceContextValue {
  orgId: string;
  meId: string;
  /** Users of the organization with Ambra open right now (any state) */
  onlineIds: ReadonlySet<string>;
  statusOf: (userId: string | null | undefined) => PersonStatus;
  /** The signed-in user as others see them */
  me: PersonStatus;
  /** The signed-in user's stored status (to edit one part, keep the rest) */
  myRecord: UserStatusRecord | null;
  /** No input in this tab for 10 minutes (or hidden that long) */
  meIdle: boolean;
  /** "Nie przeszkadzać" is on: no sounds, toasts or popping chat windows */
  quiet: boolean;
  setStatus: (input: StatusInput) => Promise<void>;
  now: number;
}

const PresenceContext = createContext<PresenceContextValue | null>(null);

export const presenceKeys = {
  statuses: (orgId: string) => ["user-statuses", orgId] as const,
};

/** Status context; null outside the dashboard (no organization) */
export function useOptionalPresence(): PresenceContextValue | null {
  return useContext(PresenceContext);
}

/** What others see for one person; offline outside the provider */
export function usePersonStatus(userId: string | null | undefined): PersonStatus {
  const presence = useContext(PresenceContext);
  return presence && userId ? presence.statusOf(userId) : OFFLINE_STATUS;
}

/** Mounts the provider once the organization and the user are known */
export function PresenceRoot({ children }: { children: ReactNode }) {
  const orgId = useAppStoreV2((s) => s.activeOrgId);
  const meId = useUserStoreV2((s) => s.user?.id ?? null);
  if (!orgId || !meId) return <>{children}</>;
  return (
    <PresenceProvider orgId={orgId} meId={meId}>
      {children}
    </PresenceProvider>
  );
}

/**
 * Who is online and how reachable, for the whole dashboard:
 * - joins "org:<org>:presence" (Realtime Presence, one entry per tab) and
 *   tracks `active` / `idle` (10 minutes without mouse, keyboard or touch);
 * - loads hand-set states and own status texts (`user_statuses`) and refetches
 *   them when someone's `status_at` in presence changes.
 */
export function PresenceProvider({
  orgId,
  meId,
  children,
}: {
  orgId: string;
  meId: string;
  children: ReactNode;
}) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();
  const [metas, setMetas] = useState<Record<string, PresenceMeta[]>>({});
  const [meIdle, setMeIdle] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const trackedRef = useRef<PresenceMeta>({ state: "active", status_at: null });
  const seenStatusAt = useRef(new Map<string, string | null | undefined>());

  const statuses = useQuery({
    queryKey: presenceKeys.statuses(orgId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "user_statuses" as never,
        { p_org: orgId } as never
      );
      if (error) throw error;
      return (data ?? []) as unknown as UserStatusRecord[];
    },
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });

  const records = useMemo(() => {
    const map = new Map<string, UserStatusRecord>();
    for (const record of statuses.data ?? []) map.set(record.user_id, record);
    return map;
  }, [statuses.data]);
  const myRecord = records.get(meId) ?? null;

  const track = useCallback((patch: PresenceMeta) => {
    trackedRef.current = { ...trackedRef.current, ...patch };
    const channel = channelRef.current;
    if (channel) void channel.track({ ...trackedRef.current });
  }, []);

  // Keep the own status_at in presence so the other tabs and people refetch
  useEffect(() => {
    const statusAt = myRecord?.updated_at ?? null;
    if (trackedRef.current.status_at !== statusAt) track({ status_at: statusAt });
  }, [myRecord?.updated_at, track]);

  // Presence channel
  useEffect(() => {
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    void (async () => {
      await supabase.realtime.setAuth().catch(() => undefined);
      // supabase-js hands back an existing channel with the same topic
      const stale = supabase
        .getChannels()
        .find((existing) => existing.topic === `realtime:org:${orgId}:presence`);
      if (stale) await supabase.removeChannel(stale);
      if (!active) return;
      channel = supabase.channel(`org:${orgId}:presence`, {
        config: { private: true, presence: { key: meId } },
      });
      channelRef.current = channel;
      const current = channel;
      current
        .on("presence", { event: "sync" }, () => {
          const state = current.presenceState<PresenceMeta>();
          const next: Record<string, PresenceMeta[]> = {};
          let changed = false;
          for (const [userId, entries] of Object.entries(state)) {
            next[userId] = entries;
            const statusAt = entries.reduce<string | null>(
              (latest, entry) =>
                entry.status_at && (!latest || entry.status_at > latest) ? entry.status_at : latest,
              null
            );
            if (seenStatusAt.current.has(userId) && seenStatusAt.current.get(userId) !== statusAt) {
              changed = true;
            }
            seenStatusAt.current.set(userId, statusAt);
          }
          setMetas(next);
          if (changed)
            void queryClient.invalidateQueries({ queryKey: presenceKeys.statuses(orgId) });
        })
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void current.track({ ...trackedRef.current });
        });
    })();
    return () => {
      active = false;
      channelRef.current = null;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [meId, orgId, queryClient, supabase]);

  // Own activity: input marks active, 10 minutes without it marks idle
  const lastInput = useRef(Date.now());
  const idleRef = useRef(false);
  useEffect(() => {
    const setIdle = (idle: boolean) => {
      if (idleRef.current === idle) return;
      idleRef.current = idle;
      setMeIdle(idle);
      track({ state: idle ? "idle" : "active" });
    };
    const onInput = () => {
      if (document.visibilityState !== "visible") return;
      const at = Date.now();
      if (!idleRef.current && at - lastInput.current < ACTIVITY_THROTTLE_MS) return;
      lastInput.current = at;
      setIdle(false);
    };
    const check = () => {
      setNow(Date.now());
      if (Date.now() - lastInput.current >= IDLE_AFTER_MS) setIdle(true);
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((name) => window.addEventListener(name, onInput, { passive: true }));
    document.addEventListener("visibilitychange", onInput);
    window.addEventListener("focus", onInput);
    const timer = window.setInterval(check, TICK_MS);
    return () => {
      events.forEach((name) => window.removeEventListener(name, onInput));
      document.removeEventListener("visibilitychange", onInput);
      window.removeEventListener("focus", onInput);
      window.clearInterval(timer);
    };
  }, [track]);

  const statusOf = useCallback(
    (userId: string | null | undefined) =>
      userId ? resolveStatus(metas[userId], records.get(userId), now) : OFFLINE_STATUS,
    [metas, now, records]
  );

  const onlineIds = useMemo(
    () => new Set(Object.keys(metas).filter((id) => (metas[id]?.length ?? 0) > 0)),
    [metas]
  );

  const setStatus = useCallback(
    async (input: StatusInput) => {
      const { data, error } = await supabase.rpc(
        "user_status_set" as never,
        {
          p_availability: input.availability,
          p_availability_until: input.availabilityUntil?.toISOString() ?? null,
          p_emoji: input.emoji,
          p_text: input.text,
          p_text_until: input.textUntil?.toISOString() ?? null,
        } as never
      );
      if (error) throw error;
      const saved = data as unknown as UserStatusRecord;
      queryClient.setQueryData<UserStatusRecord[]>(presenceKeys.statuses(orgId), (list) => [
        ...(list ?? []).filter((record) => record.user_id !== meId),
        saved,
      ]);
      setNow(Date.now());
    },
    [meId, orgId, queryClient, supabase]
  );

  // The own tab counts as online even before the first sync
  const me = useMemo(() => {
    const own = metas[meId]?.length
      ? metas[meId]
      : [{ state: meIdle ? "idle" : "active" } as const];
    return resolveStatus(own, myRecord, now);
  }, [meId, meIdle, metas, myRecord, now]);

  const value = useMemo<PresenceContextValue>(
    () => ({
      orgId,
      meId,
      onlineIds,
      statusOf: (userId) => (userId === meId ? me : statusOf(userId)),
      me,
      myRecord,
      meIdle,
      quiet: me.availability === "dnd",
      setStatus,
      now,
    }),
    [me, meId, meIdle, myRecord, now, onlineIds, orgId, setStatus, statusOf]
  );

  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}
