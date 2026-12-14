/**
 * @vitest-environment node
 *
 * Tests: app/actions/tools/wdd-matcher.ts -- the PDFs a session is created from
 * are saved with the session and can be opened again later.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/server/auth/get-auth-user", async () => {
  const { createClient } = await import("@/utils/supabase/server");
  return { getAuthUser: async () => (await createClient()).auth.getUser() };
});

vi.mock("@/utils/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } }, error: null }),
    },
  }),
}));

vi.mock("@/server/loaders/v2/load-dashboard-context.v2", () => ({
  loadDashboardContextV2: vi.fn(),
}));

vi.mock("@/lib/tools/svwms-wdd-matcher/parser_v4", () => ({
  parsePdfAutoV4: vi.fn().mockResolvedValue({ detectedRole: "bc", blocks: [] }),
}));

vi.mock("@/server/services/wdd-matcher.service", () => ({
  WddMatcherService: {
    createSession: vi.fn(),
    registerFile: vi.fn(),
    uploadPdf: vi.fn(),
    markFileParsed: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    updateSessionStatus: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    listSessionFiles: vi.fn(),
    insertBlocks: vi.fn().mockResolvedValue({ success: true, data: [] }),
    insertLines: vi.fn().mockResolvedValue({ success: true, data: [] }),
    clearSessionMatches: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    insertBlockMatches: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    updateMatchSummary: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    createSourceFileUrl: vi.fn(),
  },
}));

vi.mock("@/server/services/repair-orders.service", () => ({ RepairOrdersService: {} }));
vi.mock("@/server/services/event.service", () => ({ eventService: { emit: vi.fn() } }));

import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { WddMatcherService } from "@/server/services/wdd-matcher.service";
import {
  getSourceFileUrlAction,
  persistPreparedSessionAction,
  prepareFastSessionAction,
} from "../wdd-matcher";

const CTX_UPLOAD = {
  app: { activeOrgId: "org-1", activeBranchId: "branch-1" },
  user: {
    permissionSnapshot: { allow: ["wdd_matcher.upload", "wdd_matcher.read"], deny: [] },
  },
};
const CTX_NONE = {
  app: { activeOrgId: "org-1", activeBranchId: "branch-1" },
  user: { permissionSnapshot: { allow: [], deny: [] } },
};

const SESSION = {
  id: "session-1",
  organization_id: "org-1",
  branch_id: "branch-1",
  name: "Dostawa",
  status: "pending",
  match_summary: null,
  created_by: "user-1",
  approved_by: null,
  approved_at: null,
  created_at: "2026-12-14T00:00:00Z",
  updated_at: "2026-12-14T00:00:00Z",
};

function savedFile(overrides: Record<string, unknown> = {}) {
  return {
    id: "file-1",
    session_id: "session-1",
    organization_id: "org-1",
    file_role: "bc",
    file_path: "org-1/session-1/file-1.pdf",
    file_name: "wdd.pdf",
    file_size: 4,
    brand_label: "bc",
    parsed_at: null,
    parse_error: null,
    created_at: "2026-12-14T00:00:00Z",
    ...overrides,
  };
}

function pdf(name = "wdd.pdf") {
  return new File([new Uint8Array([37, 80, 68, 70])], name, { type: "application/pdf" });
}

const service = vi.mocked(WddMatcherService, true);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadDashboardContextV2).mockResolvedValue(CTX_UPLOAD as never);
  service.createSession.mockResolvedValue({ success: true, data: SESSION } as never);
  service.registerFile.mockResolvedValue({
    success: true,
    data: savedFile({ file_path: null }),
  } as never);
  service.uploadPdf.mockResolvedValue({
    success: true,
    data: "org-1/session-1/file-1.pdf",
  } as never);
});

describe("prepareFastSessionAction", () => {
  it("saves each uploaded PDF with the new session", async () => {
    const formData = new FormData();
    formData.append("files", pdf());

    const result = await prepareFastSessionAction(formData);

    expect(result.success).toBe(true);
    expect(service.registerFile).toHaveBeenCalledWith(
      expect.anything(),
      "session-1",
      "org-1",
      "bc",
      "wdd.pdf",
      4,
      "bc"
    );
    expect(service.uploadPdf).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      "session-1",
      "file-1",
      expect.any(File)
    );
    if (result.success) {
      expect(result.data.extractedFiles[0].file.id).toBe("file-1");
      expect(result.data.extractedFiles[0].file.file_path).toBe("org-1/session-1/file-1.pdf");
    }
  });

  it("fails the session when the PDF cannot be saved", async () => {
    service.uploadPdf.mockResolvedValue({ success: false, error: "storage down" } as never);
    const formData = new FormData();
    formData.append("files", pdf());

    const result = await prepareFastSessionAction(formData);

    expect(result).toEqual({ success: false, error: "storage down" });
    expect(service.updateSessionStatus).toHaveBeenCalledWith(
      expect.anything(),
      "session-1",
      "org-1",
      "failed"
    );
  });
});

describe("persistPreparedSessionAction", () => {
  it("reuses files saved at session creation instead of uploading them again", async () => {
    service.listSessionFiles.mockResolvedValue({ success: true, data: [savedFile()] } as never);
    const formData = new FormData();
    formData.append("sessionId", "session-1");
    formData.append("extractedFiles", JSON.stringify([{ file: savedFile(), blocks: [] }]));

    const result = await persistPreparedSessionAction(formData);

    expect(result).toEqual({ success: true, data: { sessionId: "session-1" } });
    expect(service.registerFile).not.toHaveBeenCalled();
    expect(service.uploadPdf).not.toHaveBeenCalled();
    expect(service.markFileParsed).toHaveBeenCalledWith(expect.anything(), "file-1", "org-1");
  });

  it("still registers and uploads files that were not saved yet", async () => {
    service.listSessionFiles.mockResolvedValue({ success: true, data: [] } as never);
    const formData = new FormData();
    formData.append("sessionId", "session-1");
    formData.append(
      "extractedFiles",
      JSON.stringify([{ file: savedFile({ id: "temp-1", file_path: null }), blocks: [] }])
    );
    formData.append("files", pdf());

    const result = await persistPreparedSessionAction(formData);

    expect(result.success).toBe(true);
    expect(service.registerFile).toHaveBeenCalledTimes(1);
    expect(service.uploadPdf).toHaveBeenCalledTimes(1);
  });
});

describe("getSourceFileUrlAction", () => {
  it("returns a link to the saved PDF", async () => {
    service.createSourceFileUrl.mockResolvedValue({
      success: true,
      data: "https://example.test/signed",
    } as never);

    const result = await getSourceFileUrlAction("session-1", "file-1", true);

    expect(result).toEqual({ success: true, data: "https://example.test/signed" });
    expect(service.createSourceFileUrl).toHaveBeenCalledWith(
      expect.anything(),
      "session-1",
      "file-1",
      "org-1",
      { download: true }
    );
  });

  it("rejects callers without read access", async () => {
    vi.mocked(loadDashboardContextV2).mockResolvedValue(CTX_NONE as never);

    const result = await getSourceFileUrlAction("session-1", "file-1", false);

    expect(result).toEqual({ success: false, error: "Unauthorized" });
    expect(service.createSourceFileUrl).not.toHaveBeenCalled();
  });
});
