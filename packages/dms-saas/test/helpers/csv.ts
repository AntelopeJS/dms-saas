import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { onTestFinished } from "vitest";
import { appendCsvRow } from "../../src/utils/csv-file";

/** What the CSV file holds for a row of one cell, its opening quote left out. */
export function writtenCell(cell: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "csv-file-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, "out.csv");
  appendCsvRow(file, [cell]);
  return fs.readFileSync(file, "utf8").replace(/^"/, "");
}
