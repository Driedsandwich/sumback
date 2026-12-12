import type { CellLocation, HiddenValue, ParsedTable, PublishedRange, Total } from "./api.js";
import { ExactSimplex, maximizeInteger } from "./simplex.js";
import type { Constraint } from "./simplex.js";

type TotalKind = "row" | "column" | "grand";
type Bounds = [lower: bigint, upper: bigint | null];

interface Arc {
  from: number;
  to: number;
  bounds: Bounds;
}

interface TotalArc extends Arc {
  description: string;
}

export interface HiddenVariable extends CellLocation {
  key: number;
  value: HiddenValue;
  bounds: Bounds;
}

export interface CellBounds {
  range: [number, number | null];
  totals: string[];
}

export const extraSuppression: HiddenValue = { marker: "x", upperBound: null };

export function isPublishedRange(total: Total): total is PublishedRange {
  return total !== null && typeof total === "object" && "kind" in total && total.kind === "range";
}

export function isHidden(total: Total): total is HiddenValue {
  return total !== null && typeof total === "object" && !isPublishedRange(total);
}

export function location(table: ParsedTable, row: number, col: number): CellLocation {
  return { row, col, label: `${table.rowLabels[row]} / ${table.columnLabels[col]}` };
}

function hiddenBounds(value: HiddenValue, zerosShown: boolean): Bounds {
  return [zerosShown ? 1n : 0n, value.upperBound === null ? null : BigInt(value.upperBound)];
}

export function totalDescription(kind: TotalKind, value: Total, label?: string): string {
  const name = label === undefined ? "grand total" : `${kind} ${JSON.stringify(label)} total`;
  const display = isHidden(value) ? value.marker : isPublishedRange(value) ? `${value.min}–${value.max}` : value;
  return `${name} ${display}`;
}

function residualBounds(
  total: Total, visible: bigint, zerosShown: boolean, description: string,
): Bounds {
  if (total === null) return [0n, null];
  const [lower, upper] = isPublishedRange(total) ? [BigInt(total.min), BigInt(total.max)] :
    isHidden(total) ? hiddenBounds(total, zerosShown) : [BigInt(total), BigInt(total)];
  const remainingLower = lower > visible ? lower - visible : 0n;
  const remainingUpper = upper === null ? null : upper - visible;
  if (remainingUpper !== null && remainingUpper < remainingLower) {
    throw new Error(`Inconsistent table: visible counts or suppression bounds conflict with ${description}.`);
  }
  return [remainingLower, remainingUpper];
}

function hasBound([lower, upper]: Bounds): boolean {
  return lower !== 0n || upper !== null;
}

export class TableModel {
  readonly hidden: HiddenVariable[] = [];
  private readonly totals: TotalArc[] = [];
  private readonly constraints: Constraint[] = [];
  private readonly balances: [plus: number, minus: number][];
  private readonly variableCount: number;
  private readonly simplex: ExactSimplex;

  constructor(table: ParsedTable, zerosShown: boolean, suppressed: ReadonlySet<number>) {
    const columnCount = table.columnLabels.length;
    const rowVisible = table.rowLabels.map(() => 0n);
    const colVisible = table.columnLabels.map(() => 0n);
    let grandVisible = 0n;
    for (const [row, cells] of table.cells.entries()) {
      for (const [col, cell] of cells.entries()) {
        const key = row * columnCount + col;
        if (typeof cell === "number" && !suppressed.has(key)) {
          const count = BigInt(cell);
          rowVisible[row] += count;
          colVisible[col] += count;
          grandVisible += count;
          continue;
        }
        const value = typeof cell === "number" ? extraSuppression : cell;
        const bounds = hiddenBounds(value, zerosShown);
        const coordinates = location(table, row, col);
        if (bounds[1] !== null && bounds[1] < bounds[0]) {
          throw new Error(`Inconsistent table: empty suppression range at ${coordinates.label}.`);
        }
        this.hidden.push({ ...coordinates, key, value, bounds });
      }
    }

    // A circulation encodes both sets of margins and the grand total.
    // An unrestricted total arc can be contracted, since its flow is a sum of nonnegative flows.
    const source = 0;
    let nodeCount = 1;
    const grandDescription = totalDescription("grand", table.grandTotal);
    const grandBounds = residualBounds(table.grandTotal, grandVisible, zerosShown, grandDescription);
    const sink = hasBound(grandBounds) ? nodeCount++ : source;
    if (sink !== source) {
      this.totals.push({ from: sink, to: source, bounds: grandBounds, description: grandDescription });
    }

    const rowNodes = table.rowTotals.map((total, row) => {
      const description = totalDescription("row", total, table.rowLabels[row]);
      const bounds = residualBounds(total, rowVisible[row], zerosShown, description);
      if (!hasBound(bounds)) return source;
      const node = nodeCount++;
      this.totals.push({ from: source, to: node, bounds, description });
      return node;
    });
    const colNodes = table.columnTotals.map((total, col) => {
      const description = totalDescription("column", total, table.columnLabels[col]);
      const bounds = residualBounds(total, colVisible[col], zerosShown, description);
      if (!hasBound(bounds)) return sink;
      const node = nodeCount++;
      this.totals.push({ from: node, to: sink, bounds, description });
      return node;
    });

    const cellArcs = this.hidden.map(({ row, col, bounds }) => ({
      from: rowNodes[row], to: colNodes[col], bounds,
    }));
    const variableArcs = [
      ...cellArcs,
      ...this.totals.filter(({ bounds: [lower, upper] }) => upper !== lower),
    ];
    this.variableCount = variableArcs.length;
    const net = Array<bigint>(nodeCount).fill(0n);
    for (const { from, to, bounds: [lower] } of [...cellArcs, ...this.totals]) {
      net[from] -= lower;
      net[to] += lower;
    }

    // Drop the source balance, which is implied by all other balances.
    this.balances = Array.from({ length: nodeCount }, () => [-1, -1]);
    for (let node = 1; node < nodeCount; node++) {
      const coefficients = variableArcs.map(({ from, to }) =>
        BigInt(Number(from === node) - Number(to === node))
      );
      if (net[node] === 0n && coefficients.every((coefficient) => coefficient === 0n)) continue;
      this.balances[node] = [this.constraints.length, this.constraints.length + 1];
      this.constraints.push(
        { coefficients, rhs: net[node] },
        { coefficients: coefficients.map((coefficient) => -coefficient), rhs: -net[node] },
      );
    }
    for (const [variable, { bounds: [lower, upper] }] of variableArcs.entries()) {
      if (upper === null) continue;
      const coefficients = Array<bigint>(this.variableCount).fill(0n);
      coefficients[variable] = 1n;
      this.constraints.push({ coefficients, rhs: upper - lower });
    }

    const simplex = ExactSimplex.feasible(this.variableCount, this.constraints);
    if (!simplex) throw new Error("Inconsistent table: the totals and suppression bounds have no feasible counts.");
    this.simplex = simplex;
  }

  isRisky(variable: number, width: bigint): boolean {
    const max = maximizeInteger(this.simplex, this.variableCount, this.constraints, variable, 1n);
    if (max.kind === "unbounded") return false;
    const min = maximizeInteger(this.simplex, this.variableCount, this.constraints, variable, -1n);
    if (min.kind !== "finite" || max.kind !== "finite") {
      throw new Error("Inconsistent table: the hidden cells have no feasible integer assignment.");
    }
    return max.value + min.value <= width;
  }

  cellBounds(variable: number): CellBounds {
    const lower = this.hidden[variable].bounds[0];
    const min = maximizeInteger(this.simplex, this.variableCount, this.constraints, variable, -1n, true);
    const max = maximizeInteger(this.simplex, this.variableCount, this.constraints, variable, 1n, true);
    if (min.kind !== "finite" || max.kind === "infeasible") {
      throw new Error("Inconsistent table: the hidden cells have no feasible integer assignment.");
    }
    const totals = new Set<string>();
    this.addSupportingTotals(min.dual, totals);
    if (max.kind === "finite") this.addSupportingTotals(max.dual, totals);
    return {
      range: [Number(lower - min.value), max.kind === "finite" ? Number(lower + max.value) : null],
      totals: [...totals],
    };
  }

  private addSupportingTotals(dual: bigint[], result: Set<string>) {
    const potential = (node: number) => {
      const [plus, minus] = this.balances[node];
      return (dual[plus] ?? 0n) - (dual[minus] ?? 0n);
    };
    for (const { from, to, description } of this.totals) {
      if (potential(from) !== potential(to)) result.add(description);
    }
  }
}
