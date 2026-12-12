# Sumback

Sumback finds which suppressed counts can be recovered or tightly bounded from a published CSV table. It reports exact integer ranges and, when possible, suggests additional visible data cells to suppress. The MIT-licensed TypeScript package uses Node.js 22.18 or later. The library and CLI have no runtime dependencies. The optional MCP server uses the TypeScript MCP SDK and Zod.

## CLI

Run `npm ci` and `npm run build:core` from the repository root. Then run the CLI on the bundled examples.

```sh
npx --offline sumback examples/club_survey.csv --zeros-shown --width 1 --json report.json
npx --offline sumback examples/rectangle.csv
```

To use the package in another project, run `npm install /path/to/sumback` from that project, using the path to your built checkout. Then run `npx sumback input.csv --zeros-shown --width 1 --json report.json`. Omit `--json` or pass `--json -` to write JSON to stdout.

| Exit code | Meaning |
| --- | --- |
| 0 | Every hidden data cell is safe at the selected width, or there are no hidden data cells. |
| 2 | At least one hidden data cell in the input is exact or narrow. The JSON report is still written. |
| 1 | The input or options are invalid, the constraints are inconsistent, or a file operation failed. |

## CSV and totals

- The first record contains column labels. Each following record starts with a row label. The top-left field is ignored. Labels and counts are trimmed. Quoted fields, doubled quotes, embedded newlines in quoted fields, LF, CRLF, and a UTF-8 BOM are supported.
- Data fields contain nonnegative safe integers or a suppression marker. Accepted markers are `<k` for a positive integer cutoff, `x` or `X`, `*`, `-`, and `suppressed` (case insensitive). A `<k` marker gives a maximum of `k - 1`. All hidden counts have a minimum of zero by default. Use `--zeros-shown` to raise their minimum to one.
- A row or column labeled `Total` or `All` is detected case insensitively. Set a label with `--total-row LABEL` or `--total-column LABEL`, or use `--total-row-index N` or `--total-column-index N`. Labels match exactly after trimming the CSV. Selectors use zero-based positions before totals are removed, excluding the header record and row-label field. Use `--no-total-row` or `--no-total-column` to disable detection on an axis.
- A published numeric total constrains the sum of its data cells. A total written as `16–17` or `16-17` constrains the sum to that inclusive range. A blank total is unpublished, and an explicit suppression marker makes it a hidden total. Hidden totals obey the same marker bounds as data cells. The intersection of the total row and total column holds the grand total. To supply only a grand total, include both total axes and leave the other total fields blank. Omit both axes to supply a table without totals.

## Library

```ts
import { analyzeCsv, analyzeTable, parseCsv } from "sumback";

const csv = ",Answer,Published\nGrade 2,<3,2";
const report = analyzeCsv(csv, {
  totalColumn: "Published",
  zerosShown: true,
  width: 1,
});

const table = parseCsv(csv, { totalColumn: "Published" });
const sameReport = analyzeTable(table, { zerosShown: true, width: 1 });
```

`analyzeCsv` accepts both parsing and analysis options. `parseCsv` returns a `ParsedTable` for callers that choose to inspect or modify cells before analysis. Its axes and cell grid exclude the total axes, and its separate total fields are counts, marker objects, or `null`. In library options, total selectors accept a label, a zero-based position, or `null` to disable detection. An omitted selector uses detection. `analyzeTable` takes the parsed table and the optional `zerosShown` and `width` settings. Invalid or inconsistent inputs throw an `Error`.

## Use from an AI agent

Use the CLI for a local CSV file, the library for data already in memory, or MCP to expose both operations as tools in an AI client. See the examples in [AGENTS.md](AGENTS.md) and the file index in [llms.txt](llms.txt).

From the repository root, run `npm ci` and `npm run build:core`. Configure your MCP client to launch the built server with the repository root as its working directory.

```json
{
  "command": "node",
  "args": ["mcp/dist/server.js"]
}
```

To use the bin from a separate Node project, run `npm install --install-links /path/to/sumback @modelcontextprotocol/sdk@^1 zod@^4` there, using the path to your checkout. Configure your client to launch that project's `node_modules/.bin/sumback-mcp`. The server processes data locally and never uploads it anywhere.

Both tools accept exactly one of `csv` (the contents of a CSV file as text) or `table` (a [`ParsedTable` object](src/api.d.ts) like the result of `parseCsv`). Pass optional `zerosShown` and `width` alongside the input. Defaults are `false` and `1`. A hidden range must be wider than `width` to be safe, and `width: 0` flags only exact counts. MCP CSV input uses automatic total detection. For custom total labels or positions, call `parseCsv` with those options and send its result as `table`.

| Tool | Structured result |
| --- | --- |
| `analyze_table` | The [same JSON report as the CLI](report.schema.json). |
| `suggest_suppression` | `suggestedExtraCells`, `suggestion`, and `recheck`. When a fix is found, `recheck` is a full report after replacing the suggested cells with `x` in memory. When the input is already safe, it is the input report. When a fix is impossible, it is `null` and `suggestion.blockingCells` gives the blockers. |

Read `structuredContent` for the JSON object. The result also includes the same JSON serialized in a text content block. Analyze the final table again after applying any changes to your own copy.

## JSON report

The version 1 contract is described by the [draft 2020-12 JSON Schema](report.schema.json), also exported as `sumback/report.schema.json`.

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Currently `1`. |
| `tableSize` | Data dimensions as `{ rows, columns }`, excluding total axes. |
| `hiddenCells` | Hidden data cells in row-major order. Each gives `{ row, col, label, range, status, explanation, hiddenTotals }`. Indices are zero-based within the data grid. The display label joins the row and column labels with ` / `. |
| `range` | Inclusive `[min, max]`. A `null` maximum means the count is unbounded above. |
| `status` | `exact` for equal endpoints, `narrow` for a positive width at most `width` (default 1), and `safe` for a larger or unbounded range. Set `width: 0` to flag only exact counts. |
| `explanation` | A direct subtraction when available, or an explanation based on the supporting total equations and suppression bounds. Treat it as display text. |
| `hiddenTotals` | The applicable explicitly suppressed totals, in `row`, `column`, `grand` order. Blank or absent totals are omitted. |
| `suggestedExtraCells` | Data cell locations `{ row, col, label }` to replace with `x`, in ascending original count order with row-major ties. |
| `suggestion` | `{ status, blockingCells }`. A `found` suggestion makes every originally and additionally suppressed data cell safe. `not-needed` means the input is already safe. `impossible` lists original cells that block a fix under the given width, markers, and totals. |
| `solver` | The exact solver method and its independent brute-force verification in tests. |

The search keeps all input totals and original suppression markers fixed. It tries the smallest eligible visible counts first and checks that every suppressed data cell becomes safe. It removes redundant suggestions by re-solving. The result can depend on the greedy order, and a different set may use fewer cells. With `zerosShown` enabled, visible zeros stay visible. For example, any `<3` cell is at most one count wide with `zerosShown: true`, so extra suppressions cannot make it safe at `width: 1`.

## Examples and tests

- [Club survey](examples/club_survey.csv) exposes **Grade 1 / No** and **Grade 2 / Unsure**, each at `[2, 2]`.
- [Fixed club survey](examples/club_survey_fixed.csv) shows a two-cell secondary suppression that makes all four suppressed cells safe with the default options.
- [Rectangle](examples/rectangle.csv) shows four hidden counts with linked ranges. The published margins leave all four safe at the default width.

Run `npm ci` to install the MCP and development dependencies, then `npm test` to rebuild and execute the Node test suite. Run `npm run bench` to repeat the [measurements in NOTES.md](NOTES.md). See [current verification](CHECKS.md) and the [original core verification](CORE-CHECKS.md).
