import "../tokens.css";
import "../styles.css";
import exampleCsv from "../../examples/screen_club_survey.csv?raw";
import type { AnalysisInput, AnalysisResponse, AnalysisResult } from "./analysis-worker";
import type { CellLocation, DirectSubtraction, HiddenCellReport, ParsedTable, Total } from "../api.js";
import { NAME, TAGLINE } from "../config";

const exampleTitle = "Club survey: grade x answer";

type Coordinates = Pick<CellLocation, "row" | "col">;
type Dataset = { title: string; rowHeading: string; original: ParsedTable };
type State = Dataset & AnalysisResult;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const paste = byId<HTMLButtonElement>("paste");
const upload = byId<HTMLButtonElement>("upload");
const fileInput = byId<HTMLInputElement>("csv-file");
const mark = byId<HTMLButtonElement>("mark");
const exportButton = byId<HTMLButtonElement>("export");
const example = byId<HTMLButtonElement>("example");
const tableTitle = byId("table-title");
const tableElement = byId<HTMLTableElement>("count-table");
const tableNote = byId("table-note");
const legend = byId("legend");
const detailTitle = byId("detail-title");
const detailContent = byId("detail-content");
const fix = byId("fix");
const announcement = byId("announcement");
const pageError = byId("page-error");
const dialog = byId<HTMLDialogElement>("paste-dialog");
const form = byId<HTMLFormElement>("paste-form");
const csvText = byId<HTMLTextAreaElement>("csv-text");
const pasteError = byId("paste-error");
const submit = byId<HTMLButtonElement>("submit-paste");

document.title = NAME;
document.querySelector('meta[name="description"]')?.setAttribute("content", TAGLINE);
byId("product-name").textContent = NAME;
tableTitle.textContent = exampleTitle;

let state: State | undefined;
let selected: Coordinates | undefined;
let marking = false;
let busy = false;
let worker: Worker | undefined;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, content = "", className = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

function key({ row, col }: Coordinates) {
  return `${row}:${col}`;
}

function rangeLabel(min: number, max: number | null) {
  return max === null ? `At least ${min}` : min === max ? `Exactly ${min}` : `Between ${min} and ${max}`;
}

function displayValue(value: Total): string {
  if (value === null) return "—";
  if (typeof value === "number") return String(value);
  return "kind" in value ? `${value.min}–${value.max}` : value.marker;
}

function setError(node: HTMLElement, message: string) {
  node.textContent = message;
  node.hidden = !message;
}

function setBusy(value: boolean) {
  busy = value;
  example.disabled = value;
  submit.disabled = value;
  csvText.readOnly = value;
  mark.disabled = !state;
  exportButton.disabled = !state;
  paste.setAttribute("aria-disabled", String(value));
  upload.setAttribute("aria-disabled", String(value));
  mark.setAttribute("aria-disabled", String(value || !state));
  exportButton.setAttribute("aria-disabled", String(value || !state));
  fix.querySelector("button")?.setAttribute("aria-disabled", String(value));
  if (value) announcement.textContent = "Checking table.";
}

function analyze(input: AnalysisInput): Promise<AnalysisResult> {
  return new Promise((resolve, reject) => {
    worker ??= new Worker(new URL("./analysis-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<AnalysisResponse>) => {
      if ("error" in data) reject(new Error(data.error));
      else resolve(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker?.terminate();
      worker = undefined;
      reject(new Error("Local analysis stopped before completing the check."));
    };
    worker.postMessage(input);
  });
}

function riskSummary(report: State["report"]) {
  const exact = report.hiddenCells.filter((cell) => cell.status === "exact").length;
  const narrow = report.hiddenCells.filter((cell) => cell.status === "narrow").length;
  if (exact === 0 && narrow === 0) return "No recoverable or narrow hidden counts.";
  return `${exact} exactly recoverable, ${narrow} with a narrow range.`;
}

async function check(
  input: AnalysisInput,
  options: {
    dataset?: Omit<Dataset, "original">;
    success?: string;
    stopMarking?: boolean;
    errorNode?: HTMLElement;
    afterSuccess?: () => void;
  } = {},
) {
  if (busy) return;
  const focus = document.activeElement;
  const errorNode = options.errorNode ?? pageError;
  setBusy(true);
  setError(errorNode, "");
  try {
    const result = await analyze(input);
    const dataset = options.dataset ? { ...options.dataset, original: result.table } : state!;
    if (options.dataset || options.stopMarking) marking = false;
    if (options.dataset) {
      selected = result.report.hiddenCells.find((cell) => cell.status === "exact") ??
        result.report.hiddenCells.find((cell) => cell.status === "narrow") ?? result.report.hiddenCells[0];
    }
    state = { ...dataset, ...result };
    const restoreFocus = document.activeElement === focus;
    render();
    options.afterSuccess?.();
    if (restoreFocus && focus instanceof HTMLButtonElement && !focus.isConnected) {
      const cell = focus.dataset.cell;
      if (cell) tableElement.querySelector<HTMLButtonElement>(`[data-cell="${cell}"]`)?.focus();
      if (focus.id === "apply") {
        const heading = fix.querySelector<HTMLHeadingElement>(".all-clear h3") ?? detailTitle;
        heading.tabIndex = -1;
        heading.focus();
      }
    }
    announcement.textContent = [options.success, riskSummary(result.report)].filter(Boolean).join(" ");
  } catch (error) {
    const message = error instanceof Error ? error.message : "The table could not be checked.";
    setError(errorNode, message);
    if (!state) detailTitle.textContent = "Could not check table";
    announcement.textContent = "";
  } finally {
    setBusy(false);
  }
}

function loadExample() {
  void check({ csv: exampleCsv }, { dataset: { title: exampleTitle, rowHeading: "Grade" } });
}

function tableWithCells(current: State, locations: Coordinates[], restore = false): ParsedTable {
  const cells = current.table.cells.map((row) => row.slice());
  for (const { row, col } of locations) {
    cells[row][col] = restore ? current.original.cells[row][col] : { marker: "x", upperBound: null };
  }
  return { ...current.table, cells };
}

function chooseCell(row: number, col: number) {
  if (!state || busy) return;
  const prior = selected && tableElement.querySelector<HTMLButtonElement>(`[data-cell="${key(selected)}"]`);
  const button = tableElement.querySelector<HTMLButtonElement>(`[data-cell="${key({ row, col })}"]`)!;
  prior?.setAttribute("aria-pressed", "false");
  const tabStop = tableElement.querySelector<HTMLButtonElement>('button[tabindex="0"]');
  if (tabStop) tabStop.tabIndex = -1;
  selected = { row, col };
  button.setAttribute("aria-pressed", "true");
  button.tabIndex = 0;
  renderDetails(state);
  if (marking && typeof state.original.cells[row][col] === "number") {
    const restore = typeof state.table.cells[row][col] !== "number";
    void check({ table: tableWithCells(state, [selected], restore) });
  } else {
    const range = state.report.hiddenCells.find((cell) => cell.row === row && cell.col === col)?.range;
    announcement.textContent = `${detailTitle.textContent}. ${range ? rangeLabel(...range) : "Visible count."}`;
  }
}

function renderTable(current: State) {
  const { table, report } = current;
  const hidden = new Map(report.hiddenCells.map((cell) => [key(cell), cell]));
  const hasRowTotal = table.rowTotals.some((value) => value !== null) || table.grandTotal !== null;
  const hasColumnTotal = table.columnTotals.some((value) => value !== null) || table.grandTotal !== null;
  const columns = table.columnLabels.length + Number(hasRowTotal);
  const columnWidths = element("colgroup");
  columnWidths.append(element("col", "", "labels-column"));
  for (let index = 0; index < columns; index++) {
    columnWidths.append(element("col", "", hasRowTotal && index === columns - 1 ? "totals-column" : ""));
  }
  const head = element("thead");
  const headers = head.insertRow();
  for (const label of [current.rowHeading, ...table.columnLabels, ...(hasRowTotal ? ["Total"] : [])]) {
    const heading = element("th", label);
    heading.scope = "col";
    headers.append(heading);
  }
  const body = element("tbody");
  table.cells.forEach((values, row) => {
    const line = body.insertRow();
    const heading = element("th", table.rowLabels[row]);
    heading.scope = "row";
    line.append(heading);
    values.forEach((value, col) => {
      const id = key({ row, col });
      const result = hidden.get(id);
      const isSelected = !!selected && id === key(selected);
      const count = displayValue(value);
      const status = result?.status === "exact" ? "Recoverable" :
        result?.status === "narrow" ? "Narrow range" : result ? "Hidden" : "";
      const cell = line.insertCell();
      const button = element("button", "", `cell-button ${result?.status ?? "visible"}`);
      button.type = "button";
      button.dataset.cell = id;
      button.tabIndex = isSelected || (!selected && row === 0 && col === 0) ? 0 : -1;
      button.setAttribute("aria-pressed", String(isSelected));
      button.append(element("span", count, "cell-value"));
      if (status) button.append(" ", element("span", status, "cell-status"));
      button.append(element("span", ` ${table.rowLabels[row]} / ${table.columnLabels[col]}`, "sr-only"));
      cell.append(button);
    });
    if (hasRowTotal) line.insertCell().textContent = displayValue(table.rowTotals[row]);
  });
  tableElement.style.setProperty("--columns", String(columns));
  tableElement.replaceChildren(columnWidths, head, body);
  if (hasColumnTotal) {
    const totals = tableElement.createTFoot().insertRow();
    const heading = element("th", "Total");
    heading.scope = "row";
    totals.append(heading);
    for (const value of table.columnTotals) totals.insertCell().textContent = displayValue(value);
    if (hasRowTotal) totals.insertCell().textContent = displayValue(table.grandTotal);
  }
}

function appendProof(result: HiddenCellReport, proof: DirectSubtraction) {
  const scope = proof.kind === "grand" ? "grand total" : `${proof.label} ${proof.kind} total`;
  const [min, max] = result.range;
  const total = typeof proof.total === "number" ? displayValue(proof.total) : `(${displayValue(proof.total)})`;
  const visible = proof.visible.length > 5 ? [proof.visibleSum] : proof.visible;
  const equation = [total, ...visible].join(" − ") + ` = ${min === max ? min : `${min}–${max}`}`;
  const reason = result.status === "exact" ? `The ${scope} reveals it.` :
    `Subtracting the visible counts from the ${scope} gives this range.`;
  detailContent.append(element("p", reason, "reason"), element("p", equation, "equation"));
}

function renderDetails(current: State) {
  const { report, table, proofs } = current;
  const flagged = report.hiddenCells.some((cell) => cell.status !== "safe");
  const index = report.hiddenCells.findIndex((cell) => cell.row === selected?.row && cell.col === selected.col);
  const result = report.hiddenCells[index];
  detailContent.replaceChildren();
  detailTitle.textContent = selected ? `${table.rowLabels[selected.row]} / ${table.columnLabels[selected.col]}` : "Table results";
  if (result) {
    detailContent.append(element("p", rangeLabel(...result.range), `result ${result.status}`));
    const proof = proofs[index];
    if (proof) appendProof(result, proof);
    else detailContent.append(element("p", result.explanation, "reason"));
  } else if (selected) {
    detailContent.append(
      element("p", displayValue(table.cells[selected.row][selected.col]), "result"),
      element("p", "This count is visible. Use Mark hidden to test suppressing it.", "reason"),
    );
  }
  const summary = element("div", "", "fix-summary");
  const heading = element("h3");
  heading.id = "fix-title";
  summary.append(heading);
  fix.replaceChildren(summary);
  fix.classList.toggle("all-clear", !flagged);
  if (!flagged) {
    heading.textContent = "No hidden value can be worked out — ready to publish";
    const exportReport = element("button", "Export JSON", "primary");
    exportReport.type = "button";
    exportReport.addEventListener("click", downloadReport);
    fix.append(exportReport);
  } else if (report.suggestion.status === "found") {
    heading.textContent = "Suggested fix";
    const count = report.suggestedExtraCells.length;
    summary.append(element("p", `Also hide ${count} ${count === 1 ? "cell" : "cells"} so no hidden value can be worked out.`));
    const list = element("ul", "", "fix-list");
    list.setAttribute("aria-label", "Cells to hide");
    for (const { label } of report.suggestedExtraCells) list.append(element("li", label));
    const apply = element("button", "Apply fix and re-check", "primary");
    apply.type = "button";
    apply.id = "apply";
    apply.addEventListener("click", () => {
      if (busy) return;
      void check({ table: tableWithCells(current, report.suggestedExtraCells) }, {
        success: "Fix applied.", stopMarking: true,
      });
    });
    fix.append(apply, list);
  } else {
    heading.textContent = "No fix by hiding more cells";
    summary.append(element("p", "These counts stay exact or narrow under the current totals and markers."));
    const list = element("ul", "", "blockers");
    for (const { label } of report.suggestion.blockingCells) list.append(element("li", label));
    fix.append(list);
  }
  fix.hidden = false;
}

function renderNotes(current: State) {
  const narrow = current.report.hiddenCells.find((cell) => cell.status === "narrow");
  tableNote.textContent = marking ? "Select a cell to hide or restore its count." :
    narrow ? `${narrow.label}: Range ${narrow.range[0]}–${narrow.range[1]}` :
    current.report.hiddenCells.some((cell) => cell.status === "exact") ? "" : riskSummary(current.report);
  legend.hidden = marking || !current.report.hiddenCells.some((cell) => cell.status === "exact");
}

function render() {
  if (!state) return;
  tableTitle.textContent = state.title;
  mark.setAttribute("aria-pressed", String(marking));
  tableElement.classList.toggle("marking", marking);
  renderTable(state);
  renderDetails(state);
  renderNotes(state);
}

tableElement.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const coordinates = event.target.closest<HTMLButtonElement>("button[data-cell]")?.dataset.cell;
  if (coordinates) {
    const [row, col] = coordinates.split(":").map(Number);
    chooseCell(row, col);
  }
});

tableElement.addEventListener("keydown", (event) => {
  if (!state || !(event.target instanceof HTMLButtonElement) || !event.target.dataset.cell) return;
  const [row, col] = event.target.dataset.cell.split(":").map(Number);
  const lastRow = state.table.rowLabels.length - 1;
  const lastCol = state.table.columnLabels.length - 1;
  const destinations: Record<string, [number, number]> = {
    ArrowUp: [Math.max(0, row - 1), col], ArrowDown: [Math.min(lastRow, row + 1), col],
    ArrowLeft: [row, Math.max(0, col - 1)], ArrowRight: [row, Math.min(lastCol, col + 1)],
    Home: [row, 0], End: [row, lastCol],
  };
  if (!Object.hasOwn(destinations, event.key)) return;
  event.preventDefault();
  const [targetRow, targetCol] = destinations[event.key];
  const target = tableElement.querySelector<HTMLButtonElement>(`[data-cell="${targetRow}:${targetCol}"]`);
  if (target && target !== event.target) {
    event.target.tabIndex = -1;
    target.tabIndex = 0;
    target.focus();
  }
});

mark.addEventListener("click", () => {
  if (!state || busy) return;
  marking = !marking;
  mark.setAttribute("aria-pressed", String(marking));
  tableElement.classList.toggle("marking", marking);
  renderNotes(state);
  announcement.textContent = marking ? tableNote.textContent : "Mark hidden mode off.";
});

example.addEventListener("click", loadExample);
paste.addEventListener("click", () => {
  if (busy) return;
  setError(pasteError, "");
  dialog.showModal();
});
byId("cancel-paste").addEventListener("click", () => {
  if (!busy) dialog.close();
});
dialog.addEventListener("cancel", (event) => {
  if (busy) event.preventDefault();
});
csvText.addEventListener("input", () => setError(pasteError, ""));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void check({ csv: csvText.value }, {
    dataset: { title: "Pasted table", rowHeading: "Group" },
    errorNode: pasteError,
    afterSuccess: () => {
      csvText.value = "";
      dialog.close();
    },
  });
});

upload.addEventListener("click", () => {
  if (!busy) fileInput.click();
});
fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file || busy) return;
  setBusy(true);
  let csv: string;
  try {
    csv = await file.text();
  } catch {
    setError(pageError, "The selected file could not be read.");
    return;
  } finally {
    setBusy(false);
  }
  await check({ csv }, { dataset: { title: file.name, rowHeading: "Group" } });
});

function downloadReport() {
  if (!state || busy) return;
  const blob = new Blob([JSON.stringify(state.report, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url;
  link.download = "sumback-report.json";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  announcement.textContent = "JSON report downloaded.";
}

exportButton.addEventListener("click", downloadReport);

loadExample();
