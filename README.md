# Sumback

[Live demo](https://driedsandwich.github.io/sumback/) · [GitHub repository](https://github.com/Driedsandwich/sumback)

Sumback helps people preparing survey results, school reports, or public statistics check a count table before publishing it. The app uses row, column, and overall totals to find hidden counts that can be recovered exactly or narrowed to two consecutive values, such as 1 or 2. It explains each flag, suggests visible cells to hide, and re-checks the table locally in the browser.

![Sumback showing an example club survey where a column total reveals a hidden count of 2](screenshots/01-example-exact.png)

[Watch the 1:55 demo](video/sumback-demo.mp4)

## Quick start

Use Node.js 22.18 or later. Run each command from the repository root.

The Model Context Protocol (MCP) is a standard way for AI assistants to call local tools.

| Step | Command |
| --- | --- |
| Install dependencies | `npm ci` |
| Build the static site, CLI, and MCP server | `npm run build` |
| Run the web app locally | `npm run dev` |
| Run the command-line interface (CLI) on the bundled example | `node dist/cli.js examples/screen_club_survey.csv --json -` |
| Start the MCP server | `node mcp/dist/server.js` |

Open the address printed by `npm run dev`. In the example club survey, select **Grade 9 / Skip** to see why its hidden count can only be 1 or 2. **Apply fix and re-check** hides the listed visible cells and automatically checks all hidden cells again.

To check your own comma-separated values (CSV) table, use **Paste CSV** or **Upload CSV**. Put column names on the first row and row names in the first column. Use a row or column named `Total` or `All` for totals and put the overall total where they meet. Use a marker such as `<3` for a hidden count below 3. Enter `16–17` in a total cell to say that the total is 16 or 17. [CSV format and examples](CORE.md#csv-and-totals)

The CLI prints the report to standard output as machine-readable JSON. Exit code `2` means the input has at least one exactly recoverable hidden count or one in a narrow range. The bundled survey returns `2` and still writes its report.

Run `npm test` for the Node suite, which includes MCP integration tests. For browser tests, run `npx playwright install chromium` and then `npm run test:e2e`. After `npm run build`, run `PLAYWRIGHT_SITE=1 npm run test:e2e` to test the static build under `/sumback/`.

## Use from an AI assistant

Configure your MCP client to use the server command above with the repository root as its working directory. The server exchanges messages over standard input and output (stdio). It waits for an MCP client to send a request.

- `analyze_table` returns the same analysis report as the CLI.
- `suggest_suppression` returns the visible cells to hide, the status of the search, and a `recheck` report. If the table already passes, `recheck` is the original report. If hiding more cells cannot clear the flags, `recheck` is `null`.

Pass either the contents of a CSV file as the `csv` string, or the JSON object returned by Sumback's `parseCsv` function as `table`. The object has `rowLabels`, `columnLabels`, a `cells` grid of counts or marker objects, `rowTotals`, `columnTotals`, and `grandTotal`. [ParsedTable type](src/api.d.ts)

The optional `width` argument sets the largest difference between the endpoints of a flagged range. At the default of `1`, the browser, CLI, and MCP all flag exact counts and ranges such as 1–2. Set it to `0` in the CLI or MCP to flag only exact counts.

Here is an example request for a one-cell table.

```json
{
  "name": "analyze_table",
  "arguments": { "csv": ",Answer,Total\nGrade 2,<3,2", "width": 1 }
}
```

The server returns the following object in `structuredContent`. The row total reveals the only data cell, so hiding more cells cannot fix it (`impossible`). `blockingCells` identifies the cell that stays flagged. `hiddenTotals` lists any applicable totals explicitly marked as hidden. Here the row total is visible and the list is empty.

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

Sumback checks one table at a time, with 1–20 data rows and 1–20 data columns. It uses the table's visible counts, totals, and markers for hidden counts. Other releases and outside information can reveal values beyond the scope of this check. If a published total or a marker such as `<2` already pins a count to a narrow range, hiding other cells may leave that flag in place. The app checks the suggested set of cells, and a different set may hide fewer cells.

The browser can export the JSON report. Keep it private if it contains counts you intend to hide. Exporting the revised table as a CSV is planned.

## GitHub Pages

In the repository's Pages settings, select **GitHub Actions** as the source. A push to `main` builds the static site and deploys it under `/sumback/`. The site needs only static hosting. The CLI and MCP server are built locally from source by `npm run build`. [Pages workflow](.github/workflows/pages.yml)

## AI disclosure

Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol generated the candidate ideas, and Claude Opus 5.5, GPT-6.2 Sol and DeepSeek V4.1 Flash scored them; GPT-6.2 Sol proposed this idea. Codex (GPT-6.2 Sol) wrote the code, tests and screenshots. Claude (Opus 5.5) wrote the build instructions and reviewed the results. The participant (the person submitting this project) decided to enter, chose to submit the ideas that passed this selection, and is responsible for the final submission.

[MIT License](LICENSE)
