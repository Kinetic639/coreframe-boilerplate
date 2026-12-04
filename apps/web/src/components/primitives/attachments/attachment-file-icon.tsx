import { FileArchive, FileImage, FileSpreadsheet, FileText } from "lucide-react";
import { isImageMimeType } from "./attachment-utils";

/** "pdf" from "faktura.PDF"; empty when the name has no extension. */
export function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 && dot < fileName.length - 1 ? fileName.slice(dot + 1).toLowerCase() : "";
}

export function AttachmentFileIcon({
  contentType,
  className,
}: {
  contentType: string;
  className?: string;
}) {
  if (isImageMimeType(contentType)) return <FileImage className={className} aria-hidden />;
  if (contentType === "application/pdf" || contentType.startsWith("text/")) {
    return <FileText className={className} aria-hidden />;
  }
  if (
    contentType.includes("sheet") ||
    contentType.includes("excel") ||
    contentType === "text/csv"
  ) {
    return <FileSpreadsheet className={className} aria-hidden />;
  }
  return <FileArchive className={className} aria-hidden />;
}
