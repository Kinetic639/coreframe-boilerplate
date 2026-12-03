/**
 * CSV for spreadsheet apps: semicolon-separated (the list separator Excel
 * expects in Polish locales), CRLF line ends, a UTF-8 byte order mark so
 * Polish letters open correctly, and quotes around any value that needs them.
 * Values starting with = + - @ are prefixed with ' so a spreadsheet does not
 * run them as formulas (CSV injection).
 */
export function toCsv(
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>
): string {
  return "﻿" + rows.map((row) => row.map(cell).join(";")).join("\r\n") + "\r\n";
}

function cell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
