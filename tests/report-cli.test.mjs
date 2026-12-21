import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { format, formatText, formatJson, formatSarif } from "../src/report.mjs";
import { parseArgs, run, isDirectExecution } from "../src/cli.mjs";
import { lintPaths } from "../src/lint.mjs";

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "skilllint-cli-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function writeSkill(root, relDir, rawContent) {
  const dir = join(root, relDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), rawContent, "utf8");
  return dir;
}

function createSink(isTTY = false) {
  let content = "";
  return {
    isTTY,
    write(chunk) {
      content += chunk;
    },
    get() {
      return content;
    },
  };
}

describe("report formatters (text, json, sarif)", () => {
  test("formatText renders singular/plural nouns, PASS/WARN/FAIL states, and ANSI toggles", (t) => {
    const root = makeTempDir(t);
    writeSkill(
      root,
      "pass-skill",
      "---\nname: pass-skill\ndescription: Clean skill used to verify PASS output formatting.\n---\n# Clean\n",
    );
    writeSkill(
      root,
      "warn-skill",
      "---\nname: warn-skill\ndescription: Skill with an unknown key to verify WARN output formatting.\nextra_key: 1\n---\n# Warn\n",
    );

    const warnReport = lintPaths([root], { cwd: root });
    const plain = format(warnReport, "text", { color: false });
    assert.match(plain, /2 skills scanned/);
    assert.match(plain, /PASS pass-skill\/SKILL\.md {2}score 100/);
    assert.match(plain, /WARN warn-skill\/SKILL\.md {2}score 96/);
    assert.match(plain, /passed with warnings: 0 errors, 1 warning, average score 98\/100/);
    assert.ok(!plain.includes("\u001b["), "color: false must emit no ANSI escape codes");

    const colored = formatText(warnReport, { color: true });
    assert.ok(colored.includes("\u001b[32mPASS\u001b[0m"));
    assert.ok(colored.includes("\u001b[33mWARN\u001b[0m"));

    // Singular grammar check (1 skill, 1 error, 0 warnings)
    const singleRoot = makeTempDir(t);
    writeSkill(
      singleRoot,
      "err-skill",
      "---\nname: Bad_Name\ndescription: Single error skill for singular noun check in text formatter.\n---\n# Err\n",
    );
    // Name Bad_Name in err-skill produces NAME002 (error) + NAME003 (warning) -> 1 error, 1 warning, 1 skill
    const singleReport = lintPaths([singleRoot], { cwd: singleRoot });
    const singleText = formatText(singleReport);
    assert.match(singleText, /1 skill scanned/);
    assert.match(singleText, /failed: 1 error, 1 warning,/);
  });

  test("formatSarif maps note fallback severity and format rejects unknown styles", () => {
    const syntheticReport = {
      version: "0.1.0",
      scanned: 1,
      errors: 0,
      warnings: 0,
      score: 100,
      failed: 0,
      results: [
        {
          file: "demo/SKILL.md",
          dir: "demo",
          name: "demo",
          ok: true,
          errors: 0,
          warnings: 0,
          score: 100,
          diagnostics: [
            {
              ruleId: "INFO000",
              severity: "info",
              message: "informational note",
              file: "demo/SKILL.md",
              line: 3,
            },
          ],
        },
      ],
    };

    const sarif = JSON.parse(formatSarif(syntheticReport));
    assert.equal(sarif.runs[0].results[0].level, "note");
    assert.equal(JSON.parse(formatJson(syntheticReport)).scanned, 1);
    assert.throws(() => format(syntheticReport, "yaml"), /unknown format: yaml/);
  });
});

describe("CLI argument parsing, exit codes, SARIF I/O errors, and action.yml safety", () => {
  test("parseArgs supports short flags, repeatable --exclude, inline = syntax, and defaults paths to ['.']", () => {
    const defaults = parseArgs([]);
    assert.deepEqual(defaults.paths, ["."]);
    assert.equal(defaults.format, "text");

    assert.equal(parseArgs(["-h"]).help, true);
    assert.equal(parseArgs(["-v"]).version, true);

    const parsed = parseArgs([
      "dirA",
      "dirB",
      "--strict",
      "--allow-empty",
      "--quiet",
      "--no-color",
      "--format=sarif",
      "--max-bytes=2048",
      "--max-words=300",
      "--sarif=report.sarif",
      "--exclude",
      "vendor",
      "--exclude=fixtures",
    ]);
    assert.deepEqual(parsed.paths, ["dirA", "dirB"]);
    assert.equal(parsed.strict, true);
    assert.equal(parsed.allowEmpty, true);
    assert.equal(parsed.quiet, true);
    assert.equal(parsed.color, false);
    assert.equal(parsed.format, "sarif");
    assert.equal(parsed.maxBytes, 2048);
    assert.equal(parsed.maxWords, 300);
    assert.equal(parsed.sarif, "report.sarif");
    assert.deepEqual(parsed.exclude, ["vendor", "fixtures"]);
  });

  test("parseArgs rejects missing values, non-decimal/non-positive numbers, and unknown flags", () => {
    for (const flag of ["--format", "--sarif", "--max-bytes", "--max-words", "--exclude"]) {
      assert.throws(() => parseArgs([flag]), /needs a value/);
    }
    for (const badNum of ["0", "-10", "1.5", "1e3", "0x10", "NaN", "Infinity", ""]) {
      assert.throws(() => parseArgs(["--max-bytes", badNum]), /positive integer/, `expected rejection for ${badNum}`);
      assert.throws(() => parseArgs(["--max-words", badNum]), /positive integer/, `expected rejection for ${badNum}`);
    }
    assert.throws(() => parseArgs(["--sarif="]), /needs a value/);
    assert.throws(() => parseArgs(["--exclude="]), /needs a value/);
    assert.throws(() => parseArgs(["--max-bytes", "99999999999999999999999"]), /positive integer/);
    assert.throws(() => parseArgs(null), /argv must be an array/);
    assert.throws(() => parseArgs(["--unknown-flag"]), /unknown option/);
  });

  test("run handles invalid CLI args (exit 2), unwritable SARIF path (exit 2), and TTY color auto-detection", (t) => {
    const root = makeTempDir(t);
    writeSkill(
      root,
      "ok-skill",
      "---\nname: ok-skill\ndescription: Clean skill for CLI execution and SARIF error tests.\n---\n# Clean\n",
    );

    // Invalid flag -> exit 2 + usage printed to stderr
    const badFlagErr = createSink();
    assert.equal(run(["--bad-flag"], { stdout: createSink(), stderr: badFlagErr }), 2);
    assert.match(badFlagErr.get(), /skilllint: unknown option: --bad-flag/);
    assert.match(badFlagErr.get(), /Usage/);

    // SARIF target is an existing directory -> writeFileSync throws EISDIR -> exit 2
    const existingDir = join(root, "sarif-is-a-dir");
    mkdirSync(existingDir);
    const sarifErr = createSink();
    assert.equal(run([root, "--sarif", existingDir], { stdout: createSink(), stderr: sarifErr, cwd: root }), 2);
    assert.match(sarifErr.get(), /cannot write SARIF/);

    // --quiet suppresses successful output, but strict warnings are failures and must still report.
    const warnDir = join(root, "warn-skill");
    mkdirSync(warnDir);
    writeFileSync(
      join(warnDir, "SKILL.md"),
      "---\nname: warn-skill\ndescription: Warning-only skill for quiet strict-mode testing.\nextra_key: 1\n---\n# Warn\n",
      "utf8",
    );
    const strictWarnOut = createSink();
    assert.equal(
      run([root, "--strict", "--quiet"], { stdout: strictWarnOut, stderr: createSink(), cwd: root }),
      1,
    );
    assert.match(strictWarnOut.get(), /passed with warnings|failed:/);

    const quietOkOut = createSink();
    assert.equal(run([warnDir, "--quiet"], { stdout: quietOkOut, stderr: createSink(), cwd: root }), 0);
    assert.equal(quietOkOut.get(), "");

    // TTY color detection respects NO_COLOR environment override
    const ttyOut = createSink(true);
    assert.equal(run([root], { stdout: ttyOut, stderr: createSink(), cwd: root, env: {} }), 0);
    assert.ok(ttyOut.get().includes("\u001b["), "TTY without NO_COLOR should enable ANSI colors");

    const noColorOut = createSink(true);
    assert.equal(run([root], { stdout: noColorOut, stderr: createSink(), cwd: root, env: { NO_COLOR: "1" } }), 0);
    assert.ok(!noColorOut.get().includes("\u001b["), "NO_COLOR=1 must suppress ANSI colors even on TTY");
  });

  test("isDirectExecution matches file URLs accurately across Windows and POSIX paths", () => {
    const cliPath = join(process.cwd(), "src", "cli.mjs");
    const cliUrl = pathToFileURL(cliPath).href;
    assert.equal(isDirectExecution(cliUrl, cliPath), true);
    assert.equal(isDirectExecution(cliUrl, join(process.cwd(), "tests", "report-cli.test.mjs")), false);
    assert.equal(isDirectExecution(cliUrl, undefined), false);
  });

  test("action.yml disables shell globbing (set -f) and quotes path arguments safely", () => {
    const actionYaml = readFileSync(join(process.cwd(), "action.yml"), "utf8");
    assert.match(actionYaml, /set -f/, "action.yml must disable Bash globbing via set -f");
    assert.ok(!/args=\(\s*\$INPUT_PATHS\b/.test(actionYaml), "action.yml must not expand unquoted $INPUT_PATHS");
    assert.match(actionYaml, /"\$\{args\[@\]\}"/);
  });
});
