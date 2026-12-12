import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { analyzeCsv, analyzeTable, parseCsv } from "sumback";
import { ExactSimplex, maximizeInteger } from "../dist/simplex.js";

const example = (name) => readFileSync(new URL(`../examples/${name}.csv`, import.meta.url), "utf8");
const ranges = (report) => report.hiddenCells.map(({ range }) => range);
const locations = (report) => report.hiddenCells.map(({ row, col }) => [row, col]);

function withSuppressions(table, suppressions) {
  const cells = table.cells.map((row) => [...row]);
  for (const { row, col } of suppressions) {
    assert.equal(typeof cells[row][col], "number");
    cells[row][col] = { marker: "*", upperBound: null };
  }
  return { ...table, cells };
}

// This oracle enumerates assignments against the original table sums independently.
function bruteForce(table, zerosShown = false) {
  const values = table.cells.map((row) => row.map((value) => typeof value === "number" ? value : 0));
  const hidden = [];
  const scopes = [];
  const countBounds = (value) => {
    if (value === null) return [0, Infinity];
    if (typeof value === "number") return [value, value];
    return [Number(zerosShown), value.upperBound ?? Infinity];
  };
  function addScope(total, positions) {
    const [lower, upper] = countBounds(total);
    if (lower === 0 && upper === Infinity) return;
    const sum = positions.reduce((sum, [r, c]) => sum + values[r][c], 0);
    scopes.push({ lower, upper, sum, remaining: 0, positions });
  }
  const rows = values.flatMap((row, r) => row.map((_, c) => [r, c]));
  table.rowTotals.forEach((total, r) => addScope(total, rows.filter(([row]) => row === r)));
  table.columnTotals.forEach((total, c) => addScope(total, rows.filter(([, col]) => col === c)));
  addScope(table.grandTotal, rows);

  for (const [r, c] of rows) {
    const value = table.cells[r][c];
    if (typeof value === "number") continue;
    const [lower, cap] = countBounds(value);
    const checks = scopes.filter((scope) => scope.positions.some(([row, col]) => row === r && col === c));
    const upper = Math.min(cap, ...checks.map((scope) => scope.upper - scope.sum));
    // Without any incident finite cap the count can grow arbitrarily. For
    // existence, at most 1 is needed to meet any incident lower-only total.
    const ceiling = upper === Infinity ? Math.max(lower, 1) : upper;
    for (const scope of checks) scope.remaining += ceiling;
    hidden.push({ r, c, lower, ceiling, checks, unbounded: upper === Infinity, min: Infinity, max: -Infinity });
  }

  let assignments = 0;
  function visit(index) {
    if (scopes.some((s) => s.sum > s.upper || s.sum + s.remaining < s.lower)) return;
    if (index === hidden.length) {
      assignments++;
      for (const item of hidden) {
        const value = values[item.r][item.c];
        item.min = Math.min(item.min, value);
        item.max = Math.max(item.max, value);
      }
      return;
    }
    const { r, c, lower, ceiling, checks } = hidden[index];
    for (const s of checks) s.remaining -= ceiling;
    for (let value = lower; value <= ceiling; value++) {
      values[r][c] = value;
      for (const s of checks) s.sum += value;
      visit(index + 1);
      for (const s of checks) s.sum -= value;
    }
    for (const s of checks) s.remaining += ceiling;
  }
  visit(0);
  if (assignments === 0) return null;
  return hidden.map(({ r, c, min, max, unbounded }) => ({
    row: r, col: c, range: [min, unbounded ? null : max],
  }));
}

function assertMatchesOracle(table, report, zerosShown = false, width = 1) {
  const expected = bruteForce(table, zerosShown);
  assert.ok(expected);
  assert.deepEqual(report.hiddenCells.map(({ row, col, range }) => ({ row, col, range })), expected);
  for (const { status, range: [min, max] } of report.hiddenCells) {
    const expectedStatus = min === max ? "exact" : max !== null && max - min <= width ? "narrow" : "safe";
    assert.equal(status, expectedStatus);
  }
}

function assertFix(table, report, options = {}) {
  assert.equal(report.suggestion.status, "found");
  assert.ok(report.suggestedExtraCells.length > 0);
  const fixedTable = withSuppressions(table, report.suggestedExtraCells);
  const fixed = analyzeTable(fixedTable, options);
  assertMatchesOracle(fixedTable, fixed, options.zerosShown, options.width);
  assert.equal(fixed.hiddenCells.length, report.hiddenCells.length + report.suggestedExtraCells.length);
  assert.ok(fixed.hiddenCells.every(({ status }) => status === "safe"));
  for (const cell of report.suggestedExtraCells) {
    const remainder = report.suggestedExtraCells.filter((item) => item !== cell);
    const bounds = bruteForce(withSuppressions(table, remainder), options.zerosShown);
    assert.ok(bounds?.some(({ range: [min, max] }) => max !== null && max - min <= (options.width ?? 1)));
  }
}

test("4 by 4 published club survey recovers both counts as exactly 2", () => {
  const csv = example("club_survey");
  const report = analyzeCsv(csv, { zerosShown: true });
  assert.deepEqual(report.tableSize, { rows: 3, columns: 3 });
  assert.deepEqual(report.hiddenCells.map(({ label }) => label), ["Grade 1 / No", "Grade 2 / Unsure"]);
  assert.deepEqual(ranges(report), [[2, 2], [2, 2]]);
  assert.match(report.hiddenCells[1].explanation, /total 14 minus the visible cells 5 \+ 7 leaves 2/);
  assertMatchesOracle(parseCsv(csv), report, true);
});

test("the threshold makes the club survey impossible to fix at width 1 with zeros shown", () => {
  const report = analyzeCsv(example("club_survey"), { zerosShown: true, width: 1 });
  assert.equal(report.suggestion.status, "impossible");
  assert.equal(report.suggestion.blockingCells.length, 2);
  assert.deepEqual(report.suggestedExtraCells, []);
});

test("the club survey suggestion eliminates both exact and narrow cells at default settings", () => {
  const table = parseCsv(example("club_survey"));
  assertFix(table, analyzeTable(table));
});

test("the club survey suggestion works when zeros are shown and only exact cells count as risky", () => {
  const table = parseCsv(example("club_survey"));
  const options = { zerosShown: true, width: 0 };
  assertFix(table, analyzeTable(table, options), options);
});

test("the fixed CSV leaves all suppressed cells safe at default settings", () => {
  const csv = example("club_survey_fixed");
  const report = analyzeCsv(csv);
  assert.deepEqual(ranges(report), [[0, 2], [4, 6], [7, 9], [0, 2]]);
  assert.equal(report.suggestion.status, "not-needed");
  assertMatchesOracle(parseCsv(csv), report);
});

test("four unknowns in a rectangle have non-singleton ranges", () => {
  const csv = example("rectangle");
  const report = analyzeCsv(csv);
  assert.deepEqual(locations(report), [[0, 0], [0, 1], [1, 0], [1, 1]]);
  assert.deepEqual(ranges(report), [[0, 6], [1, 7], [0, 6], [2, 8]]);
  assert.ok(report.hiddenCells.every(({ status }) => status === "safe"));
  assertMatchesOracle(parseCsv(csv), report);
});

const fixtures = [
  ["unbounded suppression without totals", ",A,B\nR,x,1", {}, [[0, null]]],
  ["positive unknown without totals", ",A\nR,X", { zerosShown: true }, [[1, null]]],
  ["threshold without totals", ",A\nR,<5", {}, [[0, 4]]],
  ["positive threshold without totals", ",A\nR,<3", { zerosShown: true }, [[1, 2]]],
  ["threshold of one implies zero", ",A\nR,<1", {}, [[0, 0]]],
  ["default width marks a two-count interval narrow", ",A\nR,<2", {}, [[0, 1]]],
  ["width zero permits a two-count interval", ",A\nR,<2", { width: 0 }, [[0, 1]]],
  ["only a grand total with one unknown", ",A,B,Total\nR,x,3,\nTotal,,,7", {}, [[4, 4]]],
  ["only a grand total with two unknowns", ",A,B,All\nR,x,*,\nAll,,,5", { zerosShown: true }, [[1, 4], [1, 4]]],
  ["only row totals", ",A,B,All\nR,x,<3,5\nS,9,8,", {}, [[3, 5], [0, 2]]],
  ["only column totals", ",A,B\nR,-,4\nS,2,X\nTOTAL,6,9", {}, [[4, 4], [5, 5]]],
  ["grand total marked with a threshold", ",A,B,All\nR,x,1,\nAll,,,<5", {}, [[0, 3]]],
  ["hidden row total with a threshold", ",A,B,All\nR,x,1,<3", {}, [[0, 1]]],
  ["hidden column total with a threshold", ",A\nR,x\nS,1\nAll,<3", {}, [[0, 1]]],
  ["zero published total fixes unknown cells", ",A,B,Total\nR,*,x,0", {}, [[0, 0], [0, 0]]],
  ["a capped hidden cell and an uncapped hidden cell", ",A,B\nR,<3,-", {}, [[0, 2], [0, null]]],
  ["custom labels for totals", ",A,Margin\nR,x,8\nMargin,8,8", { totalRow: "Margin", totalColumn: "Margin" }, [[8, 8]]],
  ["index selectors for totals in the middle of an axis", ",Margin,A,B\nMargin,10,7,3\nR,10,x,3", { totalRow: 0, totalColumn: 0 }, [[7, 7]]],
  ["disable auto-detection", ",All\nTotal,x", { totalRow: null, totalColumn: null }, [[0, null]]],
  ["no suppressed counts", ",A,Total\nR,3,3\nTotal,3,3", {}, []],
  ["double quotes, commas, a multiline label, BOM, and CRLF", '\uFEFF,"A, yes",Total\r\n"Grade ""1""\nGroup",x,3\r\n', {}, [[3, 3]]],
  ["all generic markers", ",A,B,C,D,E,F\nR,x,X,*,-,suppressed,SUPPRESSED", {}, Array.from({ length: 6 }, () => [0, null])],
  ["hidden totals whose markers cap no count", ",A,Total\nR,x,*\nTotal,-,suppressed", {}, [[0, null]]],
];
for (const [name, csv, options, expected] of fixtures) {
  test(name, () => {
    const table = parseCsv(csv, options);
    const report = analyzeTable(table, options);
    assert.deepEqual(ranges(report), expected);
    assertMatchesOracle(table, report, options.zerosShown, options.width);
  });
}

test("hidden row, column, and grand totals are explicitly identified", () => {
  const { hiddenCells } = analyzeCsv(",A,Total\nR,x,<3\nTotal,x,*");
  assert.deepEqual(hiddenCells[0].hiddenTotals, ["row", "column", "grand"]);
  assert.match(hiddenCells[0].explanation, /row "R" total <3/);
  assert.deepEqual(analyzeCsv(",A,Total\nR,x,\nTotal,,").hiddenCells[0].hiddenTotals, []);
});

test("explanation traces combined row and grand totals to a risky cell", () => {
  const csv = ",A,B,Total\nR,x,x,6\nS,x,2,\nTotal,,,12";
  const report = analyzeCsv(csv);
  assert.deepEqual(ranges(report), [[0, 6], [0, 6], [4, 4]]);
  assert.match(report.hiddenCells[2].explanation, /row "R" total 6/);
  assert.match(report.hiddenCells[2].explanation, /grand total 12/);
  assertMatchesOracle(parseCsv(csv), report);
});

test("visible zeros stay visible with zerosShown", () => {
  const table = parseCsv(",A,B,C,Total\nR,x,0,5,9");
  const report = analyzeTable(table, { zerosShown: true });
  assert.deepEqual(report.suggestedExtraCells.map(({ col }) => col), [2]);
  assertFix(table, report, { zerosShown: true });
});

test("visible zero can be chosen when zeros may be suppressed", () => {
  const table = parseCsv(",A,B,Total\nR,x,0,3");
  const report = analyzeTable(table);
  assert.deepEqual(report.suggestedExtraCells.map(({ col }) => col), [1]);
  assertFix(table, report);
});

test("an unrelated visible cell cannot help when an original published margin already fixes the count", () => {
  const report = analyzeCsv(",A,B,Total\nR,x,x,0\nS,6,5,11");
  assert.equal(report.suggestion.status, "impossible");
  assert.equal(report.suggestion.blockingCells.length, 2);
});

test("a candidate tied to a risky margin can stay visible while other suppressions work", () => {
  const table = parseCsv(",A,B,C,Total\nR,x,0,5,9\nTotal,,0,,");
  const report = analyzeTable(table);
  assert.deepEqual(report.suggestedExtraCells.map(({ col }) => col), [2]);
  assertFix(table, report);
});

test("integer arithmetic is exact at the largest safe JSON input", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const report = analyzeCsv(`,A,B,All\nR,x,${max - 2},${max}`);
  assert.deepEqual(ranges(report), [[2, 2]]);
  assert.equal(report.suggestion.status, "found");
  assert.doesNotThrow(() => analyzeCsv(`,A,B\nR,${max},${max}`));
});

const failures = [
  ["inconsistent visible totals", ",A,Total\nR,6,5", {}, /Inconsistent table/],
  ["inconsistent margins with hidden cells", ",A,B,Total\nR,x,x,6\nTotal,4,3,7", {}, /Inconsistent table/],
  ["suppression with an empty positive range", ",A\nR,<1", { zerosShown: true }, /empty suppression range/],
  ["threshold smaller than known cells in a hidden total", ",A,B,Total\nR,x,5,<3", {}, /Inconsistent table/],
  ["inconsistent totals when no unknown is available", ",A,Total\nR,1,2", {}, /Inconsistent table/],
  ["ragged records", ",A,B\nR,x", {}, /Expected 3/],
  ["blank interior counts", ",A,B\nR,,1", {}, /Invalid count/],
  ["fractional counts", ",A\nR,1.2", {}, /Invalid count/],
  ["unsafe integers", ",A\nR,9007199254740992", {}, /Invalid count/],
  ["negative counts", ",A\nR,-2", {}, /Invalid count/],
  ["bad quoting", ',A\n"R,x', {}, /Unterminated/],
  ["ambiguous totals", ",All,Total,A\nR,1,1,1", {}, /Ambiguous/],
  ["missing named total", ",A\nR,x", { totalColumn: "Margin" }, /Unknown total column/],
  ["overlarge index", ",A\nR,x", { totalRow: 1 }, /index is out of range/],
  ["invalid width", ",A\nR,x", { width: -1 }, /Width must/],
  ["size limit", `,A\n${Array.from({ length: 21 }, (_, i) => `R${i},x`).join("\n")}`, {}, /1–20/],
];
for (const [name, csv, options, error] of failures) {
  test(`rejects ${name}`, () => assert.throws(() => analyzeCsv(csv, options), error));
}

test("branch-and-bound visits both branches of fractional optima", () => {
  const constraints = [
    { coefficients: [2n, 2n], rhs: 7n },
    { coefficients: [-2n, 2n], rhs: -1n },
    { coefficients: [1n, 0n], rhs: 4n },
  ];
  const simplex = ExactSimplex.feasible(2, constraints);
  assert.ok(simplex);
  assert.deepEqual(maximizeInteger(simplex, 2, constraints, 0, 1n), { kind: "finite", value: 3n, dual: [] });
  assert.deepEqual(maximizeInteger(simplex, 2, constraints, 0, -1n), { kind: "finite", value: -1n, dual: [] });
});

test("a feasible rational relaxation can have no integer solution", () => {
  const constraints = [
    { coefficients: [2n], rhs: 1n },
    { coefficients: [-2n], rhs: -1n },
  ];
  const simplex = ExactSimplex.feasible(1, constraints);
  assert.ok(simplex);
  assert.deepEqual(maximizeInteger(simplex, 1, constraints, 0, 1n), { kind: "infeasible" });
});

function randomGenerator(seed) {
  let state = seed;
  return (max) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * max);
  };
}

test("random general bounded integer programs agree with enumeration", () => {
  const random = randomGenerator(593904);
  for (let sample = 0; sample < 100; sample++) {
    const constraints = [
      { coefficients: [1n, 0n], rhs: 4n },
      { coefficients: [0n, 1n], rhs: 4n },
      ...Array.from({ length: 4 }, () => ({
        coefficients: [BigInt(random(7) - 3), BigInt(random(7) - 3)],
        rhs: BigInt(random(19) - 7),
      })),
    ];
    const feasible = [];
    for (let x = 0n; x <= 4n; x++) {
      for (let y = 0n; y <= 4n; y++) {
        if (constraints.every(({ coefficients: [a, b], rhs }) => a * x + b * y <= rhs)) {
          feasible.push([x, y]);
        }
      }
    }
    const simplex = ExactSimplex.feasible(2, constraints);
    if (!simplex) {
      assert.equal(feasible.length, 0, `sample ${sample}`);
      continue;
    }
    for (const variable of [0, 1]) {
      for (const direction of [1n, -1n]) {
        const actual = maximizeInteger(simplex, 2, constraints, variable, direction);
        const values = feasible.map((point) => point[variable] * direction);
        const maximum = values.reduce((a, b) => a > b ? a : b, -5n);
        assert.deepEqual(actual, values.length ? { kind: "finite", value: maximum, dual: [] } : { kind: "infeasible" });
      }
    }
  }
});

function randomTable(random, columns, zerosShown) {
  const truth = Array.from({ length: 2 }, () => Array.from({ length: columns }, () => random(4)));
  const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
  const total = (n) => {
    if (n === 0 && zerosShown) return random(2) === 0 ? null : 0;
    switch (random(5)) {
      case 0: return null;
      case 1: return { marker: `<${n + 1}`, upperBound: n };
      case 2: return { marker: "-", upperBound: null };
      default: return n;
    }
  };
  return {
    rowLabels: ["R0", "R1"],
    columnLabels: truth[0].map((_, col) => `C${col}`),
    cells: truth.map((row) => row.map((n) => {
      if (n === 0 && zerosShown) return n;
      switch (random(4)) {
        case 0: return { marker: "x", upperBound: null };
        case 1: return { marker: `<${n + 2}`, upperBound: n + 1 };
        default: return n;
      }
    })),
    rowTotals: truth.map((row) => total(sum(row))),
    columnTotals: truth[0].map((_, col) => total(sum(truth.map((row) => row[col])))),
    grandTotal: total(sum(truth.flat())),
  };
}

test("180 seeded small random tables and returned fixes agree with independent brute force", () => {
  const random = randomGenerator(0x19cafe);
  for (let i = 0; i < 180; i++) {
    const options = { zerosShown: random(2) === 0, width: random(3) };
    const table = randomTable(random, 2 + random(2), options.zerosShown);
    const report = analyzeTable(table, options);
    assertMatchesOracle(table, report, options.zerosShown, options.width);
    if (report.suggestion.status === "found") assertFix(table, report, options);
  }
});

test("impossible statuses agree with an exhaustive check of extra suppressions", () => {
  const random = randomGenerator(0x54e32);
  for (let i = 0; i < 80; i++) {
    const options = { zerosShown: random(2) === 0, width: random(3) };
    const table = randomTable(random, 2, options.zerosShown);
    const report = analyzeTable(table, options);
    const candidates = table.cells.flatMap((cells, row) => cells.flatMap((value, col) =>
      typeof value === "number" && (!options.zerosShown || value > 0) ? [{ row, col }] : []
    ));
    let fixExists = false;
    for (let subset = 0; subset < 2 ** candidates.length; subset++) {
      const extra = candidates.filter((_, i) => (subset & (1 << i)) !== 0);
      const brute = bruteForce(withSuppressions(table, extra), options.zerosShown);
      if (brute?.every(({ range: [min, max] }) => max === null || max - min > options.width)) fixExists = true;
    }
    assert.equal(report.suggestion.status !== "impossible", fixExists, `sample ${i}`);
  }
});

test("random inconsistent mutations fail if enumeration finds no feasible table", () => {
  const random = randomGenerator(0x8187);
  for (let i = 0; i < 60; i++) {
    const options = { zerosShown: random(2) === 0, width: random(3) };
    const table = randomTable(random, 2 + random(2), options.zerosShown);
    table.grandTotal = random(12);
    if (bruteForce(table, options.zerosShown)) {
      assertMatchesOracle(table, analyzeTable(table, options), options.zerosShown, options.width);
    } else {
      assert.throws(() => analyzeTable(table, options), /Inconsistent table/);
    }
  }
});

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
function runCli(...args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}

test("CLI writes a risky JSON report and exits 2", () => {
  const directory = mkdtempSync(join(tmpdir(), "sumback-"));
  try {
    const output = join(directory, "report.json");
    const path = fileURLToPath(new URL("../examples/club_survey.csv", import.meta.url));
    const result = runCli(path, "--zeros-shown", "--width", "1", "--json", output);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    const report = JSON.parse(readFileSync(output, "utf8"));
    assert.deepEqual(report, analyzeCsv(example("club_survey"), { zerosShown: true, width: 1 }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("CLI writes JSON to stdout and exits 0 for a safe table", () => {
  const path = fileURLToPath(new URL("../examples/rectangle.csv", import.meta.url));
  const result = runCli(path, "--json", "-");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), analyzeCsv(example("rectangle")));
});

test("CLI rejects conflicting switches and bad width with exit 1", () => {
  const path = fileURLToPath(new URL("../examples/rectangle.csv", import.meta.url));
  for (const args of [["--total-row", "Total", "--no-total-row"], ["--width", "-1"]]) {
    const result = runCli(path, ...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /sumback:/);
  }
});

test("CLI supports selecting and disabling explicit totals", () => {
  const path = fileURLToPath(new URL("../examples/club_survey.csv", import.meta.url));
  const result = runCli(path, "--total-row-index", "3", "--no-total-column");
  assert.equal(result.status, 2, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).tableSize, { rows: 3, columns: 4 });
});

test("the report schema is exported and covers the versioned report keys", () => {
  const path = import.meta.resolve("sumback/report.schema.json");
  const schema = JSON.parse(readFileSync(new URL(path), "utf8"));
  const report = analyzeCsv(example("club_survey"));
  assert.deepEqual(schema.required.toSorted(), Object.keys(report).toSorted());
  assert.equal(schema.properties.schemaVersion.const, report.schemaVersion);
  assert.deepEqual(schema.$defs.hiddenCell.required.toSorted(), Object.keys(report.hiddenCells[0]).toSorted());
});

test("a 20 by 20 table supports 60 hidden cells with all margins published", () => {
  const headers = Array.from({ length: 20 }, (_, i) => `C${i}`);
  const rows = Array.from({ length: 20 }, (_, row) => [
    `R${row}`, ...headers.map((_, col) => row < 5 && col < 12 ? "x" : 3), 60,
  ]);
  const csv = [
    ["", ...headers, "Total"],
    ...rows,
    ["Total", ...headers.map(() => 60), 1200],
  ].map((row) => row.join(",")).join("\n");
  const report = analyzeCsv(csv);
  assert.deepEqual(report.tableSize, { rows: 20, columns: 20 });
  assert.deepEqual(ranges(report), Array.from({ length: 60 }, () => [0, 15]));
  assert.equal(report.suggestion.status, "not-needed");
});
