/**
 * @vitest-environment node
 * Tests: src/app/api/planning/calendar-feed/[token]/route.ts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockReadFeed } = vi.hoisted(() => ({ mockReadFeed: vi.fn() }));

vi.mock("@/server/services/planning-calendar-feeds.service", () => ({
  PlanningCalendarFeedsService: { readFeed: mockReadFeed },
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => `[${key}]`,
}));
vi.mock("@/i18n/navigation", () => ({
  getPathname: ({ href }: { href: { params: { taskId: string } } }) =>
    `/dashboard/planowanie/zadania/${href.params.taskId}`,
}));

import { GET } from "../route";

const TOKEN = "0123456789abcdef".repeat(4);

function call(segment: string) {
  const request = new NextRequest(`https://app.example/api/planning/calendar-feed/${segment}`);
  return GET(request, { params: Promise.resolve({ token: segment }) });
}

describe("GET /api/planning/calendar-feed/[token]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("answers 404 for a malformed token without reading anything", async () => {
    const response = await call("not-a-token.ics");
    expect(response.status).toBe(404);
    expect(mockReadFeed).not.toHaveBeenCalled();
  });

  it("serves the person's items as iCalendar", async () => {
    mockReadFeed.mockResolvedValue({
      success: true,
      data: [
        {
          kind: "task",
          id: "t1",
          title: "Raport",
          status: "open",
          task_number: null,
          all_day: true,
          start_at: null,
          end_at: null,
          start_date: "2026-12-07",
          end_date: "2026-12-07",
          recurrence: null,
          updated_at: "2026-12-01T10:00:00Z",
          time_zone: null,
        },
      ],
    });
    const response = await call(`${TOKEN}.ics`);
    expect(mockReadFeed).toHaveBeenCalledWith({}, TOKEN);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/calendar");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    const body = await response.text();
    expect(body).toContain("SUMMARY:Raport");
    expect(body).toContain("URL:https://app.example/dashboard/planowanie/zadania/t1");
  });

  it("answers 503 when the database cannot be read", async () => {
    mockReadFeed.mockResolvedValue({ success: false, error: "down" });
    expect((await call(TOKEN)).status).toBe(503);
  });
});
