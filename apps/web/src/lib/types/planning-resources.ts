export const RESOURCE_KINDS = ["dock", "equipment", "room", "vehicle", "other"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

/** Something a calendar event books: a ramp, a forklift, a room, a vehicle. */
export interface PlanningResource {
  id: string;
  name: string;
  kind: ResourceKind;
  color: string | null;
  description: string | null;
  isActive: boolean;
}

/** A booking of the same resource that overlaps the one being saved. */
export interface ResourceConflict {
  eventId: string;
  /** null when the booking is on someone else's private calendar. */
  title: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
}

/** The error an event save returns when its resource is already booked. */
export const RESOURCE_CONFLICT_ERROR = "RESOURCE_CONFLICT";
