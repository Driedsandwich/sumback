import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analyzeCsv, analyzeTable, directSubtraction, parseCsv } from "sumback";

const example = readFileSync(new URL("../examples/screen_club_survey.csv", import.meta.url), "utf8");

test("published range totals preserve the screen fixture and the fix clears its exact and narrow counts", () => {
  const table = parseCsv(example);
  assert.deepEqual(table.rowTotals[3], { kind: "range", min: 16, max: 17 });
  assert.deepEqual(table.columnTotals[3], { kind: "range", min: 8, max: 9 });
  assert.deepEqual(table.grandTotal, { kind: "range", min: 56, max: 57 });

  const report = analyzeTable(table);
  assert.deepEqual(report.hiddenCells.map(({ range, status, hiddenTotals }) => [range, status, hiddenTotals]), [
    [[2, 2], "exact", []], [[1, 1], "exact", []], [[1, 2], "narrow", []],
  ]);
  assert.deepEqual(directSubtraction(table, report.hiddenCells[0]), {
    kind: "column", label: "Yes", total: 17, visible: [6, 4, 5], visibleSum: 15,
  });
  assert.deepEqual(directSubtraction(table, report.hiddenCells[2]), {
    kind: "row", label: "Grade 9", total: table.rowTotals[3], visible: [5, 4, 6], visibleSum: 15,
  });
  assert.equal(report.suggestion.status, "found");
  for (const { row, col } of report.suggestedExtraCells) {
    table.cells[row][col] = { marker: "x", upperBound: null };
  }
  const fixed = analyzeTable(table);
  assert.ok(fixed.hiddenCells.every(({ status }) => status === "safe"));
  assert.equal(fixed.suggestion.status, "not-needed");
});

test("range totals validate endpoints and constrain the solver", () => {
  assert.deepEqual(analyzeCsv(",A,Total\nOne,x,0-2").hiddenCells[0].range, [0, 2]);
  assert.throws(() => analyzeCsv(",A,Total\nOne,x,4-2"), /Invalid total range/);
  assert.throws(() => analyzeCsv(",A,Total\nOne,x,2-9007199254740992"), /Invalid total range/);
  assert.throws(() => analyzeCsv(",A,Total\nOne,3,0-2"), /Inconsistent table/);
  assert.throws(() => analyzeCsv(",A\nOne,1-2"), /Invalid count/);
});
