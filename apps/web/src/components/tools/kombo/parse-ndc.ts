import { readNdcWorkbook } from "@/lib/tools/kombo/read-workbook";
import type { NdcParseResult } from "@/lib/tools/kombo/types";

export type NdcReadResult = NdcParseResult | { ok: false; code: "read_failed" };

/** Parses the NDC file in a Web Worker; falls back to the main thread. */
export async function parseNdcFile(buffer: ArrayBuffer): Promise<NdcReadResult> {
  if (typeof Worker !== "undefined") {
    try {
      const worker = new Worker(new URL("./ndc.worker.ts", import.meta.url), { type: "module" });
      const result = await new Promise<NdcReadResult>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<NdcReadResult>) => resolve(e.data);
        worker.onerror = (e) => reject(e);
        worker.postMessage(buffer.slice(0));
      });
      worker.terminate();
      return result;
    } catch {
      // fall through to the main thread
    }
  }
  try {
    return await readNdcWorkbook(buffer);
  } catch {
    return { ok: false, code: "read_failed" };
  }
}
