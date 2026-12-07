"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/utils/supabase/client";
import { planningCalendarKeys } from "../_lib/calendar-state";

/** Several changes in a row (a bulk move, a copy) lead to one refetch. */
const REFRESH_DELAY_MS = 800;
/** An echo of this browser's own save arrives within this window after the save settles. */
const OWN_ECHO_WINDOW_MS = 4000;

type ChangedRow = { updated_by?: string | null };

/**
 * Keeps the open calendar live: when someone else changes a task, a ticket or
 * a calendar event in the organization, the visible days and the pool are
 * read again (absences too, for the team view). Changes arrive through RLS, so only rows the viewer may read
 * come in. Echoes of this browser's own saves are skipped (the cache already
 * shows them).
 */
export function usePlanningCalendarRealtime(orgId: string, meId: string | null) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!orgId) return;
    const supabase = createClient();
    let timer: number | undefined;
    let active = true;
    let joined = false;

    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // A save in progress refreshes when it settles; a refetch now could undo a drop on screen.
        if (queryClient.isMutating() > 0) {
          refresh();
          return;
        }
        void queryClient.invalidateQueries({
          queryKey: planningCalendarKeys.all,
          refetchType: "active",
        });
      }, REFRESH_DELAY_MS);
    };

    let lastOwnSaveAt = 0;
    const unsubscribeMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.mutation.state.status !== "pending") {
        lastOwnSaveAt = Date.now();
      }
    });
    const onChange = (row: ChangedRow) => {
      const ownEcho =
        Boolean(meId) &&
        row.updated_by === meId &&
        (queryClient.isMutating() > 0 || Date.now() - lastOwnSaveAt < OWN_ECHO_WINDOW_MS);
      if (!ownEcho) refresh();
    };
    const rowOf = (payload: { eventType: string; new: unknown; old: unknown }) =>
      (payload.eventType === "DELETE" ? payload.old : payload.new) as ChangedRow;

    const changes = supabase
      // A unique topic: supabase-js reuses a channel with the same name while
      // the previous one is still being removed.
      .channel(`planning-calendar-changes:${orgId}:${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "planning_tasks",
          filter: `organization_id=eq.${orgId}`,
        },
        (payload) => onChange(rowOf(payload))
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "app_calendar_events",
          filter: `organization_id=eq.${orgId}`,
        },
        (payload) => onChange(rowOf(payload))
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "helpdesk_tickets", filter: `org_id=eq.${orgId}` },
        () => refresh()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "planning_absences",
          filter: `organization_id=eq.${orgId}`,
        },
        () => refresh()
      );

    void supabase.realtime.setAuth().finally(() => {
      if (!active) return;
      changes.subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        // Re-joined after a dropped connection: what changed meanwhile was not delivered.
        if (joined) refresh();
        joined = true;
      });
    });

    return () => {
      active = false;
      window.clearTimeout(timer);
      unsubscribeMutations();
      void supabase.removeChannel(changes);
    };
  }, [meId, orgId, queryClient]);
}
