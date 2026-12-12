#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { analyzeTable, parseCsv } from "../../dist/index.js";
import type { ParsedTable } from "../../dist/index.js";
import packageInfo from "../../package.json" with { type: "json" };

const count = z.int().nonnegative();
const cell = z.union([count, z.object({ marker: z.string(), upperBound: count.nullable() })]);
const publishedRange = z.object({ kind: z.literal("range"), min: count, max: count });
const total = z.union([cell, publishedRange]).nullable();
const table = z.object({
  rowLabels: z.array(z.string()).min(1).max(20),
  columnLabels: z.array(z.string()).min(1).max(20),
  cells: z.array(z.array(cell).min(1).max(20)).min(1).max(20),
  rowTotals: z.array(total).min(1).max(20),
  columnTotals: z.array(total).min(1).max(20),
  grandTotal: total,
});
const input = z.strictObject({
  csv: z.string().describe("CSV text with column labels in the header and a row label in the first field of each data record.").optional(),
  table: table.describe("ParsedTable JSON in the form returned by parseCsv, with separate fields for totals.").optional(),
  zerosShown: z.boolean().describe("Set true if zeros are always shown. Hidden counts then start at one. Defaults to false.").optional(),
  width: count.describe("Maximum range width flagged as narrow. Defaults to 1. Use 0 to flag only exact counts.").optional(),
}).refine(({ csv, table }) => (csv === undefined) !== (table === undefined), {
  message: "Provide exactly one of csv or table.",
});

const inputDescription = "Send either `csv` as CSV text or `table` as ParsedTable JSON with row labels, column labels, cells and separate totals. You can also set `zerosShown` and `width`. This tool runs locally and never uploads data anywhere.";

function readTable({ csv, table }: z.infer<typeof input>): ParsedTable {
  if (csv !== undefined) return parseCsv(csv);
  if (table !== undefined) return table;
  throw new Error("Provide exactly one of csv or table.");
}

function jsonResult(content: Record<string, unknown>) {
  return {
    structuredContent: content,
    content: [{ type: "text" as const, text: JSON.stringify(content) }],
  };
}

const server = new McpServer({ name: packageInfo.name, version: packageInfo.version });
const annotations = { readOnlyHint: true, openWorldHint: false };

server.registerTool("analyze_table", {
  description: `Use Sumback to find suppressed counts that can be recovered exactly or bounded to a narrow range. Returns the same JSON report as the CLI. ${inputDescription}`,
  inputSchema: input,
  annotations,
}, (args) => jsonResult({ ...analyzeTable(readTable(args), args) }));

server.registerTool("suggest_suppression", {
  description: `Use Sumback to suggest extra visible cells to hide, then report the result of checking the table with those cells suppressed. ${inputDescription}`,
  inputSchema: input,
  annotations,
}, (args) => {
  const table = readTable(args);
  const report = analyzeTable(table, args);
  const { suggestedExtraCells, suggestion } = report;
  let recheck = null;
  if (suggestion.status === "not-needed") {
    recheck = report;
  } else if (suggestion.status === "found") {
    const cells = table.cells.map((row) => [...row]);
    for (const { row, col } of suggestedExtraCells) {
      cells[row][col] = { marker: "x", upperBound: null };
    }
    recheck = analyzeTable({ ...table, cells }, args);
  }
  return jsonResult({ suggestedExtraCells, suggestion, recheck });
});

await server.connect(new StdioServerTransport());
