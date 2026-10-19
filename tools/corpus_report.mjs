// Dogfood aggregate: lint a corpus and write counts only (no file paths or text).
import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { lintPaths } from "../src/lint.mjs";
import { VERSION } from "../src/rules.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = process.argv[2];
if (!target) {
  console.error("usage: node tools/corpus_report.mjs <skills-root>");
  process.exit(2);
}

const report = lintPaths([target]);
const byRule = {};
for (const result of report.results) {
  for (const diagnostic of result.diagnostics) {
    byRule[diagnostic.ruleId] = (byRule[diagnostic.ruleId] ?? 0) + 1;
  }
}
const aggregate = {
  generatedAt: new Date().toISOString(),
  skilllint: VERSION,
  corpus: "local Agent Skills collection",
  scanned: report.scanned,
  errors: report.errors,
  warnings: report.warnings,
  averageScore: report.score,
  failed: report.failed,
  byRule,
  note: "Aggregate only. File paths and skill text are intentionally not included.",
};
writeFileSync(resolve(root, "docs", "corpus-report.json"), JSON.stringify(aggregate, null, 2) + "\n");
console.log(JSON.stringify(aggregate, null, 2));
process.exit(0);
