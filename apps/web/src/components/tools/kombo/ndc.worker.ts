/// <reference lib="webworker" />
import { readNdcWorkbook } from "@/lib/tools/kombo/read-workbook";

/** Reads the NDC file off the main thread, so the page does not freeze. */
self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  try {
    const XLSX = await import("xlsx");
    self.postMessage(await readNdcWorkbook(event.data, XLSX));
  } catch {
    self.postMessage({ ok: false, code: "read_failed" });
  }
};
