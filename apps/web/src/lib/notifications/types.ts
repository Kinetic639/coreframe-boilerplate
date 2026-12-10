import { targetRoute } from "@/lib/object-links";

/**
 * Notifications (bell): one row per recipient about one object. Rows come from
 * the notification RPCs of migration 20261011054231_notifications.sql; the
 * sentence shown is composed in the app from `type`, `data` and the actor.
 */

export type NotificationType =
  | "ticket.new"
  | "ticket.assigned"
  | "ticket.status"
  | "comment"
  | "mention"
  /** Someone answered my chat message ("Odpowiedz") */
  | "reply"
  | "task.assigned"
  | "task.status"
  | "task.due";

export type NotificationTargetType =
  | "helpdesk.ticket"
  | "planning.task"
  | "workshop.repair_order"
  | "chat.conversation";

export type NotificationFilter = "all" | "unread" | "mentions" | "assigned";

/** Tabs of the bell and of the notifications page, in order */
export const NOTIFICATION_FILTERS: NotificationFilter[] = ["all", "unread", "mentions", "assigned"];

export interface NotificationActor {
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
}

export interface AppNotification {
  id: string;
  organization_id: string;
  type: NotificationType | (string & {});
  target_type: NotificationTargetType | (string & {});
  target_id: string;
  /** Number of the object as it was then (HD-000014, PT-000008, ZL number) */
  target_code: string | null;
  /** Title of the object as it was then */
  title: string;
  /** Excerpt of the comment, for comment notifications */
  snippet: string | null;
  data: Record<string, unknown>;
  created_at: string;
  read_at: string | null;
  actor: NotificationActor | null;
}

export interface NotificationCursor {
  createdAt: string;
  id: string;
}

export interface NotificationsPage {
  notifications: AppNotification[];
  nextCursor: NotificationCursor | null;
}

export const NOTIFICATIONS_PAGE_SIZE = 30;
/** The unread count is capped by the database */
export const NOTIFICATIONS_UNREAD_CAP = 100;

export interface NotificationRoute {
  pathname: string;
  query?: Record<string, string>;
}

/** Route of the object a notification is about, or null for unknown targets */
export function notificationRoute(
  notification: Pick<AppNotification, "target_type" | "target_id"> &
    Partial<Pick<AppNotification, "target_code" | "data">>
): NotificationRoute | null {
  switch (notification.target_type) {
    case "helpdesk.ticket":
    case "planning.task":
    case "workshop.repair_order":
      // Tickets and tasks open by their number in their list's side panel
      // (a deleted one shows "not found" there instead of a 404 page)
      return targetRoute(
        notification.target_type,
        notification.target_id,
        notification.target_code ?? null
      );
    case "chat.conversation": {
      // A mention or a reply opens the conversation at that message
      const messageId = notification.data?.message_id;
      return {
        pathname: "/dashboard/messages",
        query:
          typeof messageId === "string" && messageId
            ? { c: notification.target_id, m: messageId }
            : { c: notification.target_id },
      };
    }
    case "platform.feedback":
      return {
        pathname: "/dashboard/account/feedback",
        query: { selected: notification.target_id },
      };
    default:
      return null;
  }
}

/** Same as notificationRoute, as one string (tests, plain links) */
export function notificationHref(
  notification: Pick<AppNotification, "target_type" | "target_id"> &
    Partial<Pick<AppNotification, "target_code" | "data">>
): string | null {
  const route = notificationRoute(notification);
  if (!route) return null;
  return route.query ? `${route.pathname}?${new URLSearchParams(route.query)}` : route.pathname;
}
