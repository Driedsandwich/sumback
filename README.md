# Sumback

[Live demo](https://driedsandwich.github.io/sumback/) · [Demo video](https://youtu.be/Gb7BvWXwrvQ) · [GitHub repository](https://github.com/Driedsandwich/sumback)

Sumback helps people preparing survey results, school reports, or public statistics check a count table before publishing it. The app uses row, column, and overall totals to find hidden counts that can be recovered exactly or narrowed to two consecutive values, such as 1 or 2. It explains each flag, suggests visible cells to hide, and re-checks the table locally in the browser.

![Sumback showing an example club survey where a column total reveals a hidden count of 2](screenshots/01-example-exact.png)

## Quick start

Open the live demo to try the bundled club survey or check your own CSV. To run Sumback from a local checkout, use Node.js 22.18 or later and run the commands below from the repository root.

| When to run it | Command |
| --- | --- |
| First, install dependencies for the local checkout | `npm ci` |
| To open the web app on your machine | `npm run dev` |
| To build the static site or prepare the CLI and MCP server | `npm run build` |
| After building, to run the command-line interface (CLI) on the bundled survey | `node dist/cli.js examples/screen_club_survey.csv --json -` |
| After building, to start the Model Context Protocol (MCP) server | `node mcp/dist/server.js` |

Open the address printed by `npm run dev`. In the example club survey, select **Grade 9 / Skip** to see why its hidden count can only be 1 or 2. **Apply fix and re-check** hides the listed visible cells and automatically checks all hidden cells again.

To check your own comma-separated values (CSV) table, use **Paste CSV** or **Upload CSV**. Put column names on the first row and row names in the first column. Label a total row or column `Total` or `All`. To include an overall total, add both a total row and a total column and put the overall total at their intersection. Leave any unpublished totals blank. Use a marker such as `<3` for a hidden count below 3. Enter `16–17` in a total cell to say that the total is 16 or 17. [CSV format and examples](CORE.md#csv-and-totals)

The CLI prints the report to standard output as machine-readable JSON. Exit code `2` means the input has at least one exactly recoverable hidden count or one in a narrow range. The bundled survey returns `2` and still writes its report.

Run `npm test` to build the CLI and MCP server and run the Node unit and integration tests. Playwright's Chromium install is needed only to run the browser tests. If Chromium is missing, run `npx playwright install chromium` before running `npm run test:e2e`. After `npm run build`, run `PLAYWRIGHT_SITE=1 npm run test:e2e` to test the static build under `/sumback/`.

## Use from an AI assistant

The Model Context Protocol (MCP) lets an AI assistant call Sumback's local tools. Build Sumback, then add a server entry to your MCP client. Use the launch settings below and replace the path with the full path to the built server in your checkout. The client starts the process and exchanges messages with it over standard input and output (stdio).

```json
{
  "command": "node",
  "args": ["/absolute/path/to/sumback/mcp/dist/server.js"]
}
```

- `analyze_table` returns the same analysis report as the CLI.
- `suggest_suppression` returns `suggestedExtraCells` with the visible cells to hide, `suggestion.status` with the outcome of the search for a fix, and `recheck` with the report. With `found`, `recheck` covers the table after hiding the suggested cells. With `not-needed`, the original table has no flags and `recheck` is the original report. With `impossible`, hiding more cells cannot clear the flags and `recheck` is `null`.

Pass the CSV text as `csv` or a parsed table object as `table`. To produce that object from CSV text in Node.js, import `parseCsv` from the built Sumback package and call it as shown below. Send the returned object as the MCP argument `table`.

```js
import { parseCsv } from "sumback";

const table = parseCsv(",Answer,Total\nGrade 2,<3,2");
```

The object has `rowLabels`, `columnLabels`, a `cells` grid, `rowTotals`, `columnTotals`, and `grandTotal`. A visible cell is a number, and a hidden cell is a marker object such as `{ "marker": "<3", "upperBound": 2 }`. [ParsedTable type](src/api.d.ts)

The optional `width` argument sets the largest difference between the endpoints of a flagged range. At the default of `1`, the browser, CLI, and MCP all flag exact counts and ranges such as 1–2. To flag only exact counts, add `--width 0` to the CLI command or pass `"width": 0` in the MCP tool arguments.

Here is an example request for a one-cell table.

```json
{
  "name": "analyze_table",
  "arguments": { "csv": ",Answer,Total\nGrade 2,<3,2", "width": 1 }
}
```

In a successful MCP tool call, `structuredContent` is the field of the tool result that holds Sumback's JSON object. In this example, the row total reveals the only data cell, so hiding more cells cannot fix it (`impossible`). `blockingCells` identifies the cell that stays flagged. For each hidden cell, `hiddenTotals` names the totals marked as hidden among that cell's row total, column total, and overall total. Here the row total is visible and the list is empty.

```json
{
  "schemaVersion": 1,
  "tableSize": { "rows": 1, "columns": 1 },
  "hiddenCells": [
    {
      "row": 0,
      "col": 0,
      "label": "Grade 2 / Answer",
      "range": [2, 2],
      "status": "exact",
      "explanation": "Row \"Grade 2\" total 2 minus 0 visible counts leaves 2.",
      "hiddenTotals": []
    }
  ],
  "suggestedExtraCells": [],
  "suggestion": {
    "status": "impossible",
    "blockingCells": [{ "row": 0, "col": 0, "label": "Grade 2 / Answer" }]
  },
  "solver": {
    "method": "exact-rational-simplex-branch-and-bound",
    "verification": "independent-brute-force-in-tests"
  }
}
```

[CLI and MCP details](CORE.md#use-from-an-ai-agent)

## Limits

Sumback checks one table at a time, with 1–20 data rows and 1–20 data columns. It uses the table's visible counts, totals, and markers for hidden counts. Other tables published from the same dataset, or information from outside the table, can still reveal hidden counts.

If a published total or a marker such as `<2` already pins a count to a narrow range, hiding other cells may leave that flag in place. When Sumback finds a fix, it verifies that hiding the suggested cells clears all flags, including for the newly hidden cells. A different set of cells may also clear every flag while hiding fewer counts.

The browser can export the JSON report. Keep it private if it contains counts you intend to hide. Exporting the revised table as a CSV is planned.

## GitHub Pages

In the repository's Pages settings, select **GitHub Actions** as the source. A push to `main` builds the static site and deploys it under `/sumback/`. The site needs only static hosting. The CLI and MCP server are built locally from source by `npm run build`. [Pages workflow](.github/workflows/pages.yml)

## AI disclosure

Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol generated the candidate ideas, and Claude Opus 5.5, GPT-6.2 Sol and DeepSeek V4.1 Flash scored them; GPT-6.2 Sol proposed this idea. Codex (GPT-6.2 Sol) wrote the code, tests and screenshots. Codex (GPT-6.2 Sol) also wrote the README, the Devpost text and the program that renders the demo video from captures of the running app. Gemini 4 Neon suggested readability edits to the Devpost text, and GPT-6.2 Sol and Claude (Opus 5.5) checked them against the original wording; edits that changed the meaning were not used. Claude (Opus 5.5) wrote the build instructions and the video script, reviewed the results and made small documentation fixes. The narration is a synthetic voice (Kokoro). AI reviewers (Claude Opus 5.5, DeepSeek V4.1 Flash, Qwen4 35B A3B and Cursor Composer 2.5) read the drafts and flagged unclear parts. The participant (the person submitting this project) decided to enter, chose to submit the ideas that passed this selection, and is responsible for the final submission.

[MIT License](LICENSE)
