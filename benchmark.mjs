import { cpus } from "node:os";
import { analyzeTable } from "sumback";

const size = 20;
const sum = (numbers) => numbers.reduce((total, value) => total + value, 0);
const labels = (prefix) => Array.from({ length: size }, (_, index) => prefix + index);
const truth = Array.from({ length: size }, (_, row) =>
  Array.from({ length: size }, (_, col) => 1 + (11 * row + 7 * col) % 9)
);
const rowTotals = truth.map(sum);
const columnTotals = truth[0].map((_, col) => sum(truth.map((row) => row[col])));
const unknown = { marker: "x", upperBound: null };

const scenarios = [
  {
    name: "Overlapping cycles",
    hide: (row, col) => [row, (row + 1) % size, (row + 2) % size].includes(col),
  },
  {
    name: "Secondary suppression search",
    hide: (row, col) => (row === 0 ? col === 0 : col < 3) || (row === 1 && col === 4) || (row === 2 && col === 5),
  },
];

console.log(`Node ${process.version}, ${process.platform} ${process.arch}, ${cpus()[0]?.model}`);
for (const { name, hide } of scenarios) {
  const table = {
    rowLabels: labels("R"),
    columnLabels: labels("C"),
    cells: truth.map((cells, row) => cells.map((value, col) => hide(row, col) ? unknown : value)),
    rowTotals,
    columnTotals,
    grandTotal: sum(rowTotals),
  };
  const run = () => analyzeTable(table, { zerosShown: true });
  const result = run();
  const times = [];
  for (let repetition = 0; repetition < 5; repetition++) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const risky = result.hiddenCells.filter(({ status }) => status !== "safe").length;
  console.log(`${name} | ${result.hiddenCells.length} hidden | ${risky} risky | ${result.suggestedExtraCells.length} extra`);
  console.log(`  Median ${times[2].toFixed(1)} ms (range ${times[0].toFixed(1)}–${times[4].toFixed(1)} ms)`);
}
