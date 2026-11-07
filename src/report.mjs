// @ts-check
import { RULES } from "./rules.mjs";

/**
 * @typedef {import("./lint.mjs").LintReport} LintReport
 * @typedef {import("./rules.mjs").SkillLintResult} SkillLintResult
 * @typedef {"error" | "warning" | "note"} SarifLevel
 * @typedef {"text" | "json" | "sarif"} ReportFormat
 * @typedef {(code: string, text: string) => string} Painter
 */

/**
 * Maps internal diagnostic severity strings to SARIF 2.1.0 `level` values.
 * @param {string} severity
 * @returns {SarifLevel}
 */
function severityToSarifLevel(severity) {
  if (severity === "error") return "error";
  if (severity === "warning") return "warning";
  return "note";
}

/**
 * Creates an ANSI escape painter (or identity function when color is disabled).
 * @param {boolean} color
 * @returns {Painter}
 */
function createPainter(color) {
  if (!color) return (_code, text) => text;
  return (code, text) => `\u001b[${code}m${text}\u001b[0m`;
}

/**
 * Renders a single skill's result lines for terminal display.
 * @param {SkillLintResult} result
 * @param {Painter} paint
 * @returns {string[]}
 */
function formatSkillResultLines(result, paint) {
  if (result.diagnostics.length === 0) {
    return [`${paint("32", "PASS")} ${result.file}  score ${result.score}`];
  }
  const badge = result.ok ? paint("33", "WARN") : paint("31", "FAIL");
  const lines = [`${badge} ${result.file}  score ${result.score}`];
  for (const item of result.diagnostics) {
    const tag = item.severity === "error" ? paint("31", "error") : paint("33", "warn ");
    lines.push(`  ${item.file}:${item.line}  ${tag}  ${item.ruleId}  ${item.message}`);
  }
  return lines;
}

/**
 * Serializes a `LintReport` as indented JSON.
 * @param {LintReport} report
 * @returns {string}
 */
export function formatJson(report) {
  return JSON.stringify(report, null, 2);
}

/**
 * Formats a `LintReport` as a human-readable terminal summary.
 * @param {LintReport} report
 * @param {{ color?: boolean | undefined }} [options]
 * @returns {string}
 */
export function formatText(report, { color = false } = {}) {
  const paint = createPainter(Boolean(color));
  const lines = [
    `${paint("1", "skilllint")} ${report.version} — ${report.scanned} skill${report.scanned === 1 ? "" : "s"} scanned`,
  ];
  for (const result of report.results) {
    lines.push(...formatSkillResultLines(result, paint));
  }
  const verdict = report.errors > 0
    ? paint("31", "failed")
    : report.warnings > 0
      ? paint("33", "passed with warnings")
      : paint("32", "clean");
  lines.push("");
  lines.push(
    `${verdict}: ${report.errors} error${report.errors === 1 ? "" : "s"}, ${report.warnings} warning${report.warnings === 1 ? "" : "s"}, average score ${report.score}/100`,
  );
  return lines.join("\n");
}

/**
 * Builds SARIF `reportingDescriptor` rule metadata entries from `RULES`.
 * @returns {Array<{
 *   id: string,
 *   shortDescription: { text: string },
 *   defaultConfiguration: { level: SarifLevel },
 *   help: { text: string },
 * }>}
 */
function buildSarifRules() {
  return Object.entries(RULES).map(([id, rule]) => ({
    id,
    shortDescription: { text: rule.summary },
    defaultConfiguration: { level: severityToSarifLevel(rule.severity) },
    help: { text: rule.summary },
  }));
}

/**
 * Builds SARIF `result` entries from all skill diagnostics in `report`.
 * @param {LintReport} report
 * @returns {Array<{
 *   ruleId: string,
 *   level: SarifLevel,
 *   message: { text: string },
 *   locations: Array<{
 *     physicalLocation: {
 *       artifactLocation: { uri: string },
 *       region: { startLine: number },
 *     },
 *   }>,
 * }>}
 */
function buildSarifResults(report) {
  const results = [];
  for (const result of report.results) {
    for (const item of result.diagnostics) {
      results.push({
        ruleId: item.ruleId,
        level: severityToSarifLevel(item.severity),
        message: { text: item.message },
        locations: [{
          physicalLocation: {
            artifactLocation: { uri: item.file },
            region: { startLine: item.line },
          },
        }],
      });
    }
  }
  return results;
}

/**
 * Serializes a `LintReport` as a GitHub Code Scanning-compatible SARIF 2.1.0 JSON string.
 * @param {LintReport} report
 * @returns {string}
 */
export function formatSarif(report) {
  return JSON.stringify({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: {
        driver: {
          name: "skilllint",
          version: report.version,
          informationUri: "https://github.com/vanovri/skilllint",
          rules: buildSarifRules(),
        },
      },
      results: buildSarifResults(report),
    }],
  }, null, 2);
}

/**
 * Formats a `LintReport` in `"text"`, `"json"`, or `"sarif"` style.
 * @param {LintReport} report
 * @param {string} [style]
 * @param {{ color?: boolean | undefined }} [options]
 * @returns {string}
 */
export function format(report, style = "text", options = {}) {
  if (style === "json") return formatJson(report);
  if (style === "sarif") return formatSarif(report);
  if (style === "text") return formatText(report, options);
  const error = /** @type {RangeError & { code?: string }} */ (
    new RangeError(`unknown format: ${style}`)
  );
  error.code = "EUSAGE";
  throw error;
}
