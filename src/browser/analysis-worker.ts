import { analyzeTable, directSubtraction, parseCsv } from "../index.js";
import type { DirectSubtraction, ParsedTable, Report } from "../api.js";

export type AnalysisInput = { csv: string } | { table: ParsedTable };
export type AnalysisResult = {
  table: ParsedTable;
  report: Report;
  proofs: (DirectSubtraction | undefined)[];
};
export type AnalysisResponse = AnalysisResult | { error: string };

self.addEventListener("message", ({ data }: MessageEvent<AnalysisInput>) => {
  let response: AnalysisResponse;
  try {
    const table = "csv" in data ? parseCsv(data.csv) : data.table;
    const report = analyzeTable(table);
    const proofs = report.hiddenCells.map((cell) =>
      cell.status === "safe" ? undefined : directSubtraction(table, cell),
    );
    response = { table, report, proofs };
  } catch (error) {
    response = { error: error instanceof Error ? error.message : "The table could not be checked." };
  }
  self.postMessage(response);
});
