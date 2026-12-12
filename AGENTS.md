# Sumback

Work with the table locally. Use Node.js 22.18 or later. Run `npm ci` and `npm run build:core` from the repository root to build the CLI and library under `dist/` and the MCP server under `mcp/dist/`.

## CLI

Use a local CSV path. Capture JSON on stdout. Exit code `0` means no exact or narrow cells, `2` means the JSON reports a leak or narrow range, and `1` means the command failed.

```sh
node dist/cli.js examples/club_survey.csv --width 1 --json -
```

## Library

Use `analyzeCsv` for CSV text and `analyzeTable` for an in-memory `ParsedTable` like the object returned by `parseCsv`. The library throws for invalid or inconsistent inputs.

```ts
import { analyzeCsv } from "sumback";
const report = analyzeCsv(",Answer,Total\nGrade 2,<3,2", { width: 1 });
```

## MCP over stdio

Connect the client to `sumback-mcp` or launch `node mcp/dist/server.js` from the repository root. Call `tools/list` to discover both tools. Here is one `tools/call` params object.

```json
{
  "name": "analyze_table",
  "arguments": { "csv": ",Answer,Total\nGrade 2,<3,2", "width": 1 }
}
```

Pass either the literal CSV contents in `csv` or a [`ParsedTable` object](src/api.d.ts) in `table`. Optional `zerosShown` and `width` default to `false` and `1`. Read `structuredContent` on success. For `analyze_table` it is the [JSON report](report.schema.json). With the same arguments, `suggest_suppression` returns `suggestedExtraCells`, `suggestion`, and `recheck`. The recheck is a report for the table with the extra suppressions applied, the original report if already safe, or `null` if a fix is impossible. Read the text block if the call returns `isError: true`. Both tools run locally and never upload data.
