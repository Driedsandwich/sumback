#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { analyzeCsv } from "./index.js";

const usage = `Sumback checks whether published totals reveal hidden counts.

Usage: sumback input.csv [--zeros-shown] [--width N] [--json FILE]
              [--total-row LABEL | --total-row-index N | --no-total-row]
              [--total-column LABEL | --total-column-index N | --no-total-column]

Write JSON to stdout by default, or use --json FILE to write it to a file.
Total indices are zero-based before removing totals, excluding the header and row labels.
Exit codes: 0 no risky cells, 2 risky cells, 1 input or execution error.`;

function integerOption(value: string, name: string): number {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number)) {
    throw new Error(`${name} must be a nonnegative safe integer.`);
  }
  return number;
}

function totalSelector(
  label: string | undefined, index: string | undefined, disabled: boolean | undefined, axis: string,
): string | number | null | undefined {
  const specified = Number(label !== undefined) + Number(index !== undefined) + Number(!!disabled);
  if (specified > 1) throw new Error(`Specify at most one total ${axis} option.`);
  if (disabled) return null;
  if (index !== undefined) return integerOption(index, `--total-${axis}-index`);
  return label;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "zeros-shown": { type: "boolean" },
      width: { type: "string" },
      json: { type: "string" },
      "total-row": { type: "string" },
      "total-row-index": { type: "string" },
      "no-total-row": { type: "boolean" },
      "total-column": { type: "string" },
      "total-column-index": { type: "string" },
      "no-total-column": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1) throw new Error("Expected one input CSV file. Use --help for usage.");

  const report = analyzeCsv(await readFile(positionals[0], "utf8"), {
    zerosShown: values["zeros-shown"],
    width: values.width === undefined ? undefined : integerOption(values.width, "--width"),
    totalRow: totalSelector(values["total-row"], values["total-row-index"], values["no-total-row"], "row"),
    totalColumn: totalSelector(values["total-column"], values["total-column-index"], values["no-total-column"], "column"),
  });
  const json = JSON.stringify(report, null, 2) + "\n";
  if (values.json !== undefined && values.json !== "-") {
    await writeFile(values.json, json);
  } else {
    process.stdout.write(json);
  }
  process.exitCode = report.hiddenCells.some(({ status }) => status !== "safe") ? 2 : 0;
}

main().catch((error: unknown) => {
  console.error(`sumback: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
