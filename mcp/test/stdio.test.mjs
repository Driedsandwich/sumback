import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import Ajv2020 from "ajv/dist/2020.js";
import { analyzeTable, parseCsv } from "../../dist/index.js";

const entry = fileURLToPath(new URL("../dist/server.js", import.meta.url));
const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
const schema = JSON.parse(readFileSync(new URL("../../report.schema.json", import.meta.url), "utf8"));
const validateReport = new Ajv2020({ strict: false }).compile(schema);

function example(name) {
  return fileURLToPath(new URL(`../../examples/${name}.csv`, import.meta.url));
}

async function connect(t) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry] });
  const client = new Client({ name: "sumback-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(transport);
  return client;
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError ?? false, false, JSON.stringify(result.content));
  assert.ok(result.structuredContent);
  assert.deepEqual(result.content, [{ type: "text", text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent;
}

function assertReport(report) {
  assert.ok(validateReport(report), JSON.stringify(validateReport.errors));
}

test("MCP lists both tools and describes local processing and the two input forms", async (t) => {
  const client = await connect(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name).sort(), ["analyze_table", "suggest_suppression"]);
  for (const tool of tools) {
    assert.match(tool.description, /CSV text.*ParsedTable JSON/);
    assert.match(tool.description, /never uploads data anywhere/);
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["csv", "table", "width", "zerosShown"]);
  }
});

for (const input of ["csv", "table"]) {
  for (const fixed of [false, true]) {
    const name = fixed ? "club_survey_fixed" : "club_survey";
    test(`MCP analyzes and re-checks ${name} using ${input} input`, async (t) => {
      const client = await connect(t);
      const csv = readFileSync(example(name), "utf8");
      const args = input === "csv" ? { csv } : { table: parseCsv(csv) };
      const result = await call(client, "analyze_table", args);
      assertReport(result);
      const cliResult = spawnSync(process.execPath, [cli, example(name)], { encoding: "utf8" });
      assert.equal(cliResult.status, fixed ? 0 : 2, cliResult.stderr);
      assert.deepEqual(result, JSON.parse(cliResult.stdout));

      const exactCells = result.hiddenCells
        .filter(({ status }) => status === "exact")
        .map(({ label, range }) => ({ label, range }));
      assert.deepEqual(exactCells, fixed ? [] : [
        { label: "Grade 1 / No", range: [2, 2] },
        { label: "Grade 2 / Unsure", range: [2, 2] },
      ]);

      const suppression = await call(client, "suggest_suppression", args);
      assert.deepEqual(suppression.suggestedExtraCells, result.suggestedExtraCells);
      assert.deepEqual(suppression.suggestion, result.suggestion);
      assert.equal(suppression.suggestion.status, fixed ? "not-needed" : "found");
      assertReport(suppression.recheck);
      assert.equal(suppression.recheck.hiddenCells.length, result.hiddenCells.length + suppression.suggestedExtraCells.length);
      assert.ok(suppression.recheck.hiddenCells.every(({ status }) => status === "safe"));
      const updated = parseCsv(csv);
      for (const { row, col } of suppression.suggestedExtraCells) {
        assert.equal(typeof updated.cells[row][col], "number");
        updated.cells[row][col] = { marker: "x", upperBound: null };
      }
      assert.deepEqual(suppression.recheck, analyzeTable(updated));
    });
  }
}

test("MCP honors zerosShown and width when suggesting suppressions", async (t) => {
  const client = await connect(t);
  const csv = readFileSync(example("club_survey"), "utf8");
  const impossible = await call(client, "suggest_suppression", { csv, zerosShown: true, width: 1 });
  assert.equal(impossible.suggestion.status, "impossible");
  assert.equal(impossible.suggestion.blockingCells.length, 2);
  assert.deepEqual(impossible.suggestedExtraCells, []);
  assert.equal(impossible.recheck, null);

  const possible = await call(client, "suggest_suppression", { csv, zerosShown: true, width: 0 });
  assert.equal(possible.suggestion.status, "found");
  assertReport(possible.recheck);
  assert.ok(possible.recheck.hiddenCells.every(({ status }) => status === "safe"));
});

test("MCP requires exactly one input and still accepts later calls", async (t) => {
  const client = await connect(t);
  const csv = readFileSync(example("club_survey"), "utf8");
  for (const args of [{}, { csv, table: parseCsv(csv) }]) {
    const result = await client.callTool({ name: "analyze_table", arguments: args });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Provide exactly one of csv or table/);
  }
  assertReport(await call(client, "analyze_table", { csv }));
});

test("MCP preserves published ranges in ParsedTable input and returns the same schema as CSV input", async (t) => {
  const client = await connect(t);
  const csv = readFileSync(example("screen_club_survey"), "utf8");
  const table = parseCsv(csv);
  const result = await call(client, "analyze_table", { table });
  assertReport(result);
  assert.deepEqual(result, await call(client, "analyze_table", { csv }));
  assert.deepEqual(result.hiddenCells.map(({ range }) => range), [[2, 2], [1, 1], [1, 2]]);
  const fix = await call(client, "suggest_suppression", { table });
  assertReport(fix.recheck);
  assert.ok(fix.recheck.hiddenCells.every(({ status }) => status === "safe"));
});
