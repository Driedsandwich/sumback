import type { Cell, ParsedTable, ParseOptions, Total, TotalSelector } from "./api.js";

function readRecords(input: string): string[][] {
  const csv = input.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;

  function endField() {
    record.push(field.trim());
    field = "";
    closedQuote = false;
  }

  function endRecord() {
    endField();
    if (record.length !== 1 || record[0] !== "") records.push(record);
    record = [];
  }

  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (csv[i + 1] === '"') {
        field += char;
        i++;
      } else {
        quoted = false;
        closedQuote = true;
      }
    } else if (char === ",") {
      endField();
    } else if (char === "\n" || char === "\r") {
      endRecord();
      if (char === "\r" && csv[i + 1] === "\n") i++;
    } else if (closedQuote) {
      if (char !== " " && char !== "\t") throw new Error("Unexpected text after a CSV quote.");
    } else if (char === '"') {
      if (field.trim() !== "") throw new Error("Unexpected quote in an unquoted CSV field.");
      field = "";
      quoted = true;
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error("Unterminated quoted CSV field.");
  endRecord();
  return records;
}

const hiddenMarkers = new Set(["x", "*", "-", "suppressed"]);

function parseCell(text: string, location: string): Cell {
  if (/^\d+$/.test(text) && Number.isSafeInteger(Number(text))) return Number(text);
  if (hiddenMarkers.has(text.toLowerCase())) return { marker: text, upperBound: null };
  const threshold = /^<\s*(\d+)$/.exec(text);
  if (threshold) {
    const cutoff = Number(threshold[1]);
    if (Number.isSafeInteger(cutoff) && cutoff > 0) {
      return { marker: text, upperBound: cutoff - 1 };
    }
  }
  throw new Error(`Invalid count ${JSON.stringify(text)} at ${location}.`);
}

function pickTotal(labels: string[], selector: TotalSelector | undefined, axis: string): number {
  if (selector === null) return -1;
  if (typeof selector === "number") {
    if (!Number.isInteger(selector) || selector < 0 || selector >= labels.length) {
      throw new Error(`Total ${axis} index is out of range.`);
    }
    return selector;
  }
  const matches = labels.flatMap((label, index) =>
    (selector === undefined ? /^(all|total)$/i.test(label) : label === selector)
      ? [index]
      : []
  );
  if (matches.length > 1) throw new Error(`Ambiguous total ${axis}. Select it by index.`);
  if (matches.length === 0 && selector !== undefined) {
    throw new Error(`Unknown total ${axis} ${JSON.stringify(selector)}.`);
  }
  return matches[0] ?? -1;
}

export function parseCsv(csv: string, options: ParseOptions = {}): ParsedTable {
  const [header, ...records] = readRecords(csv);
  if (!header || header.length < 2 || records.length === 0) {
    throw new Error("Expected a CSV header and at least one data row.");
  }
  const columnLabels = header.slice(1);
  const rowLabels = records.map((record) => record[0]);
  if (rowLabels.includes("") || columnLabels.includes("")) {
    throw new Error("Row and column labels must be nonempty.");
  }

  for (const [index, record] of records.entries()) {
    if (record.length !== header.length) {
      throw new Error(`CSV record ${index + 2} has ${record.length} fields. Expected ${header.length}.`);
    }
  }

  const totalRow = pickTotal(rowLabels, options.totalRow, "row");
  const totalColumn = pickTotal(columnLabels, options.totalColumn, "column");
  const rows = rowLabels.flatMap((_, index) => index === totalRow ? [] : [index]);
  const columns = columnLabels.flatMap((_, index) => index === totalColumn ? [] : [index]);
  if (rows.length === 0 || columns.length === 0) {
    throw new Error("Expected at least one data row and one data column after removing totals.");
  }

  const location = (row: number, col: number) =>
    `${JSON.stringify(rowLabels[row])} / ${JSON.stringify(columnLabels[col])}`;
  function readTotal(row: number, col: number): Total {
    if (row < 0 || col < 0) return null;
    const field = records[row][col + 1];
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(field);
    if (range) {
      const min = Number(range[1]);
      const max = Number(range[2]);
      if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max) {
        throw new Error(`Invalid total range ${JSON.stringify(field)} at ${location(row, col)}.`);
      }
      return { kind: "range", min, max };
    }
    return field === "" ? null : parseCell(field, location(row, col));
  }
  return {
    rowLabels: rows.map((row) => rowLabels[row]),
    columnLabels: columns.map((col) => columnLabels[col]),
    cells: rows.map((row) => columns.map((col) => parseCell(records[row][col + 1], location(row, col)))),
    rowTotals: rows.map((row) => readTotal(row, totalColumn)),
    columnTotals: columns.map((col) => readTotal(totalRow, col)),
    grandTotal: readTotal(totalRow, totalColumn),
  };
}
