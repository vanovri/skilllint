import { RULES } from "./rules.mjs";

function level(severity) {
  return severity === "error" ? "error" : severity === "warning" ? "warning" : "note";
}

export function formatJson(report) {
  return JSON.stringify(report, null, 2);
}

export function formatText(report, { color = false } = {}) {
  const paint = (code, text) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
  const lines = [];
  lines.push(`${paint("1", "skilllint")} ${report.version} — ${report.scanned} skill${report.scanned === 1 ? "" : "s"} scanned`);
  for (const result of report.results) {
    if (result.diagnostics.length === 0) {
      lines.push(`${paint("32", "PASS")} ${result.file}  score ${result.score}`);
      continue;
    }
    lines.push(`${result.ok ? paint("33", "WARN") : paint("31", "FAIL")} ${result.file}  score ${result.score}`);
    for (const item of result.diagnostics) {
      const tag = item.severity === "error" ? paint("31", "error") : paint("33", "warn ");
      lines.push(`  ${item.file}:${item.line}  ${tag}  ${item.ruleId}  ${item.message}`);
    }
  }
  const verdict = report.errors > 0 ? paint("31", "failed") : report.warnings > 0 ? paint("33", "passed with warnings") : paint("32", "clean");
  lines.push("");
  lines.push(`${verdict}: ${report.errors} error${report.errors === 1 ? "" : "s"}, ${report.warnings} warning${report.warnings === 1 ? "" : "s"}, average score ${report.score}/100`);
  return lines.join("\n");
}

export function formatSarif(report) {
  const ruleList = Object.entries(RULES).map(([id, rule]) => ({
    id,
    shortDescription: { text: rule.summary },
    defaultConfiguration: { level: level(rule.severity) },
    help: { text: rule.summary },
  }));
  const results = [];
  for (const result of report.results) {
    for (const item of result.diagnostics) {
      results.push({
        ruleId: item.ruleId,
        level: level(item.severity),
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
  return JSON.stringify({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: {
        driver: {
          name: "skilllint",
          version: report.version,
          informationUri: "https://github.com/vanovri/skilllint",
          rules: ruleList,
        },
      },
      results,
    }],
  }, null, 2);
}

export function format(report, style = "text", options = {}) {
  if (style === "json") return formatJson(report);
  if (style === "sarif") return formatSarif(report);
  if (style === "text") return formatText(report, options);
  throw new Error(`unknown format: ${style}`);
}
