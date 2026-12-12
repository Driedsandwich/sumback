export interface HiddenValue {
  marker: string;
  upperBound: number | null;
}

export type Cell = number | HiddenValue;
export interface PublishedRange {
  kind: "range";
  min: number;
  max: number;
}

export type Total = Cell | PublishedRange | null;
export type TotalSelector = string | number | null;

export interface ParsedTable {
  rowLabels: string[];
  columnLabels: string[];
  cells: Cell[][];
  rowTotals: Total[];
  columnTotals: Total[];
  grandTotal: Total;
}

export interface ParseOptions {
  totalRow?: TotalSelector;
  totalColumn?: TotalSelector;
}

export interface AnalysisOptions {
  zerosShown?: boolean;
  width?: number;
}

export type Options = ParseOptions & AnalysisOptions;

export interface CellLocation {
  row: number;
  col: number;
  label: string;
}

export interface HiddenCellReport extends CellLocation {
  range: [min: number, max: number | null];
  status: "exact" | "narrow" | "safe";
  explanation: string;
  hiddenTotals: ("row" | "column" | "grand")[];
}

export interface DirectSubtraction {
  kind: "row" | "column" | "grand";
  label?: string;
  total: number | PublishedRange;
  visible: number[];
  visibleSum: number;
}

export interface Report {
  schemaVersion: 1;
  tableSize: { rows: number; columns: number };
  hiddenCells: HiddenCellReport[];
  suggestedExtraCells: CellLocation[];
  suggestion: {
    status: "not-needed" | "found" | "impossible";
    blockingCells: CellLocation[];
  };
  solver: {
    method: "exact-rational-simplex-branch-and-bound";
    verification: "independent-brute-force-in-tests";
  };
}

export function parseCsv(csv: string, options?: ParseOptions): ParsedTable;
export function analyzeTable(table: ParsedTable, options?: AnalysisOptions): Report;
export function directSubtraction(table: ParsedTable, cell: HiddenCellReport): DirectSubtraction | undefined;
export function analyzeCsv(csv: string, options?: Options): Report;
