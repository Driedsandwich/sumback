export interface Constraint {
  coefficients: bigint[];
  rhs: bigint;
}

interface Fraction {
  numerator: bigint;
  denominator: bigint;
}

interface FractionalVariable {
  index: number;
  value: Fraction;
}

type Relaxation =
  | { kind: "unbounded"; fractional: FractionalVariable | undefined }
  | {
      kind: "finite";
      value: Fraction;
      fractional: FractionalVariable | undefined;
      dual: bigint[];
    };

export type Optimum =
  | { kind: "infeasible" }
  | { kind: "unbounded" }
  | { kind: "finite"; value: bigint; dual: bigint[] };

const artificial = -1;

function floor({ numerator, denominator }: Fraction): bigint {
  const quotient = numerator / denominator;
  return numerator < 0n && numerator % denominator !== 0n ? quotient - 1n : quotient;
}

/**
 * Two-phase primal simplex for Ax <= b, x >= 0. A dictionary stores
 * x_basic = rhs - A' x_nonbasic. All entries share a positive denominator.
 */
export class ExactSimplex {
  private readonly variableCount: number;
  private readonly constraintCount: number;
  private readonly rows: bigint[][];
  private readonly basic: number[];
  private readonly nonbasic: number[];
  private denominator = 1n;
  private objective: bigint[] = [];

  private constructor(variableCount: number, constraints: Constraint[]) {
    this.variableCount = variableCount;
    this.constraintCount = constraints.length;
    this.basic = constraints.map((_, index) => variableCount + index);
    this.nonbasic = Array.from({ length: variableCount }, (_, index) => index);
    this.nonbasic.push(artificial);
    this.rows = constraints.map(({ coefficients, rhs }) => [...coefficients, -1n, rhs]);
  }

  static feasible(variableCount: number, constraints: Constraint[]): ExactSimplex | null {
    const simplex = new ExactSimplex(variableCount, constraints);
    return simplex.initialize() ? simplex : null;
  }

  private initialize(): boolean {
    const rhsIndex = this.nonbasic.length;
    let negativeRow = -1;
    for (let row = 0; row < this.rows.length; row++) {
      const rhs = this.rows[row][rhsIndex];
      if (rhs < 0n && (negativeRow < 0 || rhs < this.rows[negativeRow][rhsIndex])) {
        negativeRow = row;
      }
    }
    if (negativeRow >= 0) {
      this.setObjective(artificial, -1n);
      this.pivot(negativeRow, this.variableCount);
      if (!this.optimize() || this.objective[rhsIndex] !== 0n) return false;

      const artRow = this.basic.indexOf(artificial);
      if (artRow >= 0) {
        const column = this.rows[artRow].findIndex((value, index) => index < rhsIndex && value !== 0n);
        if (column >= 0) {
          this.pivot(artRow, column);
        } else {
          this.rows.splice(artRow, 1);
          this.basic.splice(artRow, 1);
        }
      }
    }

    const artColumn = this.nonbasic.indexOf(artificial);
    if (artColumn >= 0) {
      this.nonbasic.splice(artColumn, 1);
      for (const row of this.rows) row.splice(artColumn, 1);
    }
    return true;
  }

  private setObjective(variable: number, direction: bigint) {
    const basicRow = this.basic.indexOf(variable);
    if (basicRow >= 0) {
      this.objective = this.rows[basicRow].map((entry) => direction * entry);
    } else {
      this.objective = Array<bigint>(this.nonbasic.length + 1).fill(0n);
      this.objective[this.nonbasic.indexOf(variable)] = -direction * this.denominator;
    }
  }

  private pivot(leaving: number, entering: number) {
    const pivotRow = this.rows[leaving];
    const pivot = pivotRow[entering];
    const positive = pivot > 0n;
    const magnitude = positive ? pivot : -pivot;
    const previousDenominator = this.denominator;

    // Fraction-free elimination. The common denominator is the absolute
    // basis determinant, so division by the previous determinant is exact.
    for (const row of [...this.rows, this.objective]) {
      if (row === pivotRow) continue;
      const factor = positive ? row[entering] : -row[entering];
      if (factor !== 0n || magnitude !== previousDenominator) {
        for (let col = 0; col < row.length; col++) {
          if (col === entering) continue;
          if (magnitude === previousDenominator && pivotRow[col] === 0n) continue;
          const updated = row[col] * magnitude - factor * pivotRow[col];
          row[col] = previousDenominator === 1n ? updated : updated / previousDenominator;
        }
      }
      row[entering] = -factor;
    }
    if (!positive) {
      for (let col = 0; col < pivotRow.length; col++) pivotRow[col] = -pivotRow[col];
    }
    pivotRow[entering] = positive ? previousDenominator : -previousDenominator;
    this.denominator = magnitude;

    const leavingVariable = this.basic[leaving];
    this.basic[leaving] = this.nonbasic[entering];
    this.nonbasic[entering] = leavingVariable;
  }

  private optimize(): boolean {
    // Bland's rule handles degeneracy without cycling.
    const rhsIndex = this.nonbasic.length;
    for (;;) {
      let entering = -1;
      for (let col = 0; col < rhsIndex; col++) {
        if (this.nonbasic[col] === artificial || this.objective[col] >= 0n) continue;
        if (entering < 0 || this.nonbasic[col] < this.nonbasic[entering]) entering = col;
      }
      if (entering < 0) return true;

      let leaving = -1;
      for (let row = 0; row < this.rows.length; row++) {
        const coefficient = this.rows[row][entering];
        if (coefficient <= 0n) continue;
        if (leaving < 0) {
          leaving = row;
          continue;
        }
        const comparison = this.rows[row][rhsIndex] * this.rows[leaving][entering]
          - this.rows[leaving][rhsIndex] * coefficient;
        if (comparison < 0n || (comparison === 0n && this.basic[row] < this.basic[leaving])) {
          leaving = row;
        }
      }
      if (leaving < 0) return false;
      this.pivot(leaving, entering);
    }
  }

  maximize(variable: number, direction: bigint, includeDual: boolean): Relaxation {
    this.setObjective(variable, direction);
    const bounded = this.optimize();
    const rhsIndex = this.nonbasic.length;
    let fractional: FractionalVariable | undefined;
    if (this.denominator !== 1n) {
      const row = this.basic.findIndex((index, row) =>
        index < this.variableCount && this.rows[row][rhsIndex] % this.denominator !== 0n
      );
      if (row >= 0) {
        fractional = {
          index: this.basic[row],
          value: { numerator: this.rows[row][rhsIndex], denominator: this.denominator },
        };
      }
    }
    if (!bounded) return { kind: "unbounded", fractional };
    const dual = includeDual ? Array<bigint>(this.constraintCount).fill(0n) : [];
    if (includeDual) {
      for (const [col, index] of this.nonbasic.entries()) {
        // Dual multipliers share the denominator. Their numerators suffice for tracing support.
        if (index >= this.variableCount) dual[index - this.variableCount] = this.objective[col];
      }
    }
    return {
      kind: "finite",
      value: { numerator: this.objective[rhsIndex], denominator: this.denominator },
      fractional,
      dual,
    };
  }
}

export function maximizeInteger(
  root: ExactSimplex,
  variableCount: number,
  constraints: Constraint[],
  variable: number,
  direction: bigint,
  includeDual = false,
): Optimum {
  const nodes = [{ simplex: root, branches: [] as Constraint[] }];
  let best: Extract<Optimum, { kind: "finite" }> | undefined;
  while (nodes.length > 0) {
    const { simplex, branches } = nodes.pop()!;
    const result = simplex.maximize(variable, direction, includeDual && branches.length === 0);
    if (result.kind === "finite" && best && floor(result.value) <= best.value) continue;

    if (!result.fractional) {
      if (result.kind === "unbounded") return { kind: "unbounded" };
      best = { kind: "finite", value: floor(result.value), dual: result.dual };
      continue;
    }

    const { index, value } = result.fractional;
    const below = floor(value);
    const upper = Array<bigint>(variableCount).fill(0n);
    const lower = Array<bigint>(variableCount).fill(0n);
    upper[index] = 1n;
    lower[index] = -1n;
    for (const branch of [
      { coefficients: lower, rhs: -(below + 1n) },
      { coefficients: upper, rhs: below },
    ]) {
      const next = [...branches, branch];
      const child = ExactSimplex.feasible(variableCount, [...constraints, ...next]);
      if (child) nodes.push({ simplex: child, branches: next });
    }
  }
  return best ?? { kind: "infeasible" };
}
