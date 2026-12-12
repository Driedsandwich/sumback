import type {
  AnalysisOptions, Cell, CellLocation, DirectSubtraction, HiddenCellReport, ParsedTable, Report, Total,
} from "./api.js";
import { parseCsv } from "./csv.js";
import { isHidden, isPublishedRange, location, TableModel, totalDescription } from "./model.js";
import type { CellBounds, HiddenVariable } from "./model.js";

export { parseCsv };

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validCell(value: Cell | undefined): boolean {
  return validCount(value) || (
    !!value && typeof value === "object" && typeof value.marker === "string" &&
    (value.upperBound === null || validCount(value.upperBound))
  );
}

function validateTable(table: ParsedTable) {
  const rows = table.rowLabels.length;
  const cols = table.columnLabels.length;
  if (rows < 1 || rows > 20 || cols < 1 || cols > 20) {
    throw new Error("Supported tables have 1–20 data rows and 1–20 data columns.");
  }
  if (table.cells.length !== rows || table.rowTotals.length !== rows || table.columnTotals.length !== cols) {
    throw new Error("The table dimensions and total arrays must agree.");
  }
  if (table.cells.some((row) => row.length !== cols || !Array.from(row).every(validCell))) {
    throw new Error("Every data cell must be a nonnegative safe integer or a valid suppression marker.");
  }
  const totals = [...table.rowTotals, ...table.columnTotals, table.grandTotal];
  if (totals.some((value) => isPublishedRange(value)
    ? !validCount(value.min) || !validCount(value.max) || value.min > value.max
    : value !== null && !validCell(value))) {
    throw new Error("Totals must be nonnegative safe integers, valid suppression markers, ranges, or null.");
  }
}

function classify([min, max]: CellBounds["range"], width: number): HiddenCellReport["status"] {
  if (min === max) return "exact";
  if (max !== null && max - min <= width) return "narrow";
  return "safe";
}

function subtraction(
  table: ParsedTable, row: number, col: number, [min, max]: CellBounds["range"],
): DirectSubtraction | undefined {
  const scopes = [
    { kind: "row", label: table.rowLabels[row], total: table.rowTotals[row], cells: table.cells[row] },
    { kind: "column", label: table.columnLabels[col], total: table.columnTotals[col], cells: table.cells.map((cells) => cells[col]) },
    { kind: "grand", label: undefined, total: table.grandTotal, cells: table.cells.flat() },
  ] as const;
  for (const { kind, label, total, cells } of scopes) {
    if (total === null || isHidden(total)) continue;
    const visible = cells.filter((cell): cell is number => typeof cell === "number");
    if (visible.length !== cells.length - 1) continue;
    const sum = visible.reduce((acc, count) => acc + BigInt(count), 0n);
    const [low, high] = isPublishedRange(total) ? [total.min, total.max] : [total, total];
    if (max !== null && BigInt(low) - sum === BigInt(min) && BigInt(high) - sum === BigInt(max)) {
      return { kind, label, total, visible, visibleSum: Number(sum) };
    }
  }
}

export const directSubtraction: typeof import("./api.js").directSubtraction = (table, { row, col, range }) =>
  subtraction(table, row, col, range);

function directEquation(table: ParsedTable, { row, col }: HiddenVariable, range: CellBounds["range"]): string | undefined {
  const proof = subtraction(table, row, col, range);
  if (!proof || typeof proof.total !== "number") return;
  const { kind, label, total, visible, visibleSum } = proof;
  const description = totalDescription(kind, total, label);
  const expression = visible.length > 5 ? `${visible.length} visible cells summing to ${visibleSum}` :
    visible.length > 0 ? `the visible cells ${visible.join(" + ")}` : "0 visible counts";
  const capitalized = description[0].toUpperCase() + description.slice(1);
  return `${capitalized} minus ${expression} leaves ${range[0]}.`;
}

function explain(
  table: ParsedTable, cell: HiddenVariable, bounds: CellBounds, zerosShown: boolean,
): string {
  const [min, max] = bounds.range;
  if (min === max) {
    const direct = directEquation(table, cell, bounds.range);
    if (direct) return direct;
  }

  let basis: string;
  if (bounds.totals.length > 0) {
    const names = new Intl.ListFormat("en", { type: "conjunction" }).format(bounds.totals);
    basis = `The constraints from ${names} and the suppression bounds`;
  } else if (cell.value.upperBound !== null) {
    const zeroRule = zerosShown ? "the rule that zeros are shown" : "nonnegative counts";
    basis = `The ${JSON.stringify(cell.value.marker)} marker and ${zeroRule}`;
  } else {
    basis = zerosShown ? "The rule that zeros are shown and the applicable totals" : "The applicable count constraints";
  }
  if (max === null) return `${basis} allow counts starting at ${min} with no finite upper bound.`;
  if (min === max) return `${basis} fix the count at ${min}.`;
  return `${basis} allow counts from ${min} through ${max}.`;
}

function risky(
  table: ParsedTable, zerosShown: boolean, width: number, chosen: ReadonlySet<number>, firstOnly = false,
): HiddenVariable[] {
  const model = new TableModel(table, zerosShown, chosen);
  const result: HiddenVariable[] = [];
  const maximumRiskWidth = BigInt(width);
  for (const [index, cell] of model.hidden.entries()) {
    if (!model.isRisky(index, maximumRiskWidth)) continue;
    result.push(cell);
    if (firstOnly) break;
  }
  return result;
}

type Suggestion = Pick<Report, "suggestion" | "suggestedExtraCells">;

function suggest(
  table: ParsedTable, original: TableModel, report: HiddenCellReport[], zerosShown: boolean, width: number,
): Suggestion {
  const impossible = (cells: CellLocation[]): Suggestion => ({
    suggestedExtraCells: [],
    suggestion: {
      status: "impossible",
      blockingCells: cells.map(({ row, col, label }) => ({ row, col, label })),
    },
  });
  if (report.every(({ status }) => status === "safe")) {
    return { suggestedExtraCells: [], suggestion: { status: "not-needed", blockingCells: [] } };
  }
  const capped = original.hidden.filter(({ bounds: [lower, upper] }) =>
    upper !== null && upper - lower <= BigInt(width)
  );
  if (capped.length > 0) return impossible(capped);

  const columnCount = table.columnLabels.length;
  const candidates = table.cells.flatMap((cells, row) => cells.flatMap((value, col) => {
    if (typeof value !== "number" || (zerosShown && value === 0)) return [];
    return [{ key: row * columnCount + col, value, ...location(table, row, col) }];
  }));
  candidates.sort((a, b) => a.value - b.value || a.key - b.key);

  // An added cell that remains risky when all candidates are suppressed must
  // stay visible in any successful fix. Removing such cells can expose others.
  const available = new Set(candidates.map(({ key }) => key));
  for (;;) {
    const failures = risky(table, zerosShown, width, available);
    if (failures.length === 0) break;
    const blocked = failures.filter(({ key }) => !available.has(key));
    if (blocked.length > 0) return impossible(blocked);
    for (const { key } of failures) available.delete(key);
  }

  const chosen = new Set<number>();
  const working = candidates.filter(({ key }) => available.has(key));
  for (const { key } of working) {
    chosen.add(key);
    if (risky(table, zerosShown, width, chosen, true).length === 0) break;
  }
  function prune(order: typeof working) {
    const kept = new Set(chosen);
    let previousSize: number;
    do {
      previousSize = kept.size;
      for (const { key } of order) {
        if (!kept.delete(key)) continue;
        if (risky(table, zerosShown, width, kept, true).length > 0) kept.add(key);
      }
    } while (previousSize !== kept.size);
    return kept;
  }

  const keepSmallerFirst = prune(working.slice().reverse());
  const keepLargerFirst = prune(working);
  const best = keepSmallerFirst.size <= keepLargerFirst.size ? keepSmallerFirst : keepLargerFirst;
  return {
    suggestedExtraCells: working.flatMap(({ key, row, col, label }) => best.has(key) ? [{ row, col, label }] : []),
    suggestion: { status: "found", blockingCells: [] },
  };
}

export const analyzeTable: typeof import("./api.js").analyzeTable = (table, options = {}) => {
  validateTable(table);
  const { zerosShown = false, width = 1 }: AnalysisOptions = options;
  if (typeof zerosShown !== "boolean") throw new Error("zerosShown must be a boolean.");
  if (!validCount(width)) throw new Error("Width must be a nonnegative safe integer.");

  const model = new TableModel(table, zerosShown, new Set());
  const hiddenCells: HiddenCellReport[] = model.hidden.map((cell, index) => {
    const { row, col, label } = cell;
    const bounds = model.cellBounds(index);
    const hiddenTotals: HiddenCellReport["hiddenTotals"] = [];
    const totals: [HiddenCellReport["hiddenTotals"][number], Total][] = [
      ["row", table.rowTotals[row]], ["column", table.columnTotals[col]], ["grand", table.grandTotal],
    ];
    for (const [kind, total] of totals) {
      if (isHidden(total)) hiddenTotals.push(kind);
    }
    return {
      row,
      col,
      label,
      range: bounds.range,
      status: classify(bounds.range, width),
      explanation: explain(table, cell, bounds, zerosShown),
      hiddenTotals,
    };
  });
  return {
    schemaVersion: 1,
    tableSize: { rows: table.rowLabels.length, columns: table.columnLabels.length },
    hiddenCells,
    ...suggest(table, model, hiddenCells, zerosShown, width),
    solver: {
      method: "exact-rational-simplex-branch-and-bound",
      verification: "independent-brute-force-in-tests",
    },
  };
};

export const analyzeCsv: typeof import("./api.js").analyzeCsv = (csv, options = {}) =>
  analyzeTable(parseCsv(csv, options), options);
