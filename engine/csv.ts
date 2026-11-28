// A small RFC 4180 reader: quoted fields, doubled quotes, commas and line breaks inside quotes.

export interface CsvTable {
  headers: string[];
  /** Each record keeps the 1-based line it started on, counting the header as line 1. */
  rows: { line: number; values: Record<string, string> }[];
}

export function parseCsv(text: string): CsvTable {
  const src = text.replace(/^﻿/, "");
  const records: { line: number; fields: string[] }[] = [];
  let field = "";
  let fields: string[] = [];
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let sawAnything = false;

  const endRecord = () => {
    fields.push(field);
    // Rows that are only commas, which spreadsheet exports often leave at the end, are skipped.
    if (sawAnything && fields.some((value) => value.trim() !== "")) {
      records.push({ line: recordLine, fields });
    }
    field = "";
    fields = [];
    sawAnything = false;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (ch === "\n") line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      sawAnything = true;
    } else if (ch === ",") {
      fields.push(field);
      field = "";
      sawAnything = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      field += ch;
      sawAnything = true;
    }
  }
  if (quoted) throw new Error(`Unclosed quote in CSV, starting near line ${recordLine}`);
  if (sawAnything || field !== "" || fields.length > 0) endRecord();

  const header = records.shift();
  if (!header) return { headers: [], rows: [] };
  const headers = header.fields.map((h) => h.trim());
  const rows = records.map((record) => {
    const values: Record<string, string> = {};
    headers.forEach((name, index) => {
      values[name] = (record.fields[index] ?? "").trim();
    });
    return { line: record.line, values };
  });
  return { headers, rows };
}

function quote(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(headers: string[], rows: Record<string, string>[]): string {
  const lines = [headers.map(quote).join(",")];
  for (const row of rows) lines.push(headers.map((h) => quote(row[h] ?? "")).join(","));
  return lines.join("\n") + "\n";
}
