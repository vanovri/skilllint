import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFrontmatter } from "../src/frontmatter.mjs";
import { lintSkill, RULES } from "../src/rules.mjs";
import { lintPaths, discoverSkills } from "../src/lint.mjs";
import { formatText, formatSarif, formatJson } from "../src/report.mjs";
import { run, parseArgs } from "../src/cli.mjs";

function workspace() {
  return mkdtempSync(join(tmpdir(), "skilllint-"));
}

function makeSkill(root, directory, frontmatter, body = "# Body\n\nDo the thing.\n", extra = {}) {
  const dir = join(root, directory);
  mkdirSync(dir, { recursive: true });
  const text = frontmatter === null ? body : `---\n${frontmatter}\n---\n${body}`;
  writeFileSync(join(dir, "SKILL.md"), text, "utf8");
  for (const [path, content] of Object.entries(extra)) {
    const target = join(dir, path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return dir;
}

const GOOD = "name: good-skill\ndescription: Use this skill when checking that the linter accepts a well-formed fixture.";

// ------------------------------------------------------------------ frontmatter
test("parses scalars, quoted values and key line numbers", () => {
  const parsed = parseFrontmatter('---\nname: "quoted-name"\ndescription: \'single quoted\'\n---\nbody');
  assert.equal(parsed.present, true);
  assert.equal(parsed.closed, true);
  assert.equal(parsed.data.name, "quoted-name");
  assert.equal(parsed.data.description, "single quoted");
  assert.equal(parsed.keyLines.get("name"), 2);
});

test("parses folded and literal block scalars", () => {
  const folded = parseFrontmatter("---\ndescription: >-\n  first line\n  second line\nname: x\n---\n");
  assert.equal(folded.data.description, "first line second line");
  const literal = parseFrontmatter("---\ndescription: |\n  line one\n  line two\n---\n");
  assert.equal(literal.data.description, "line one\nline two");
});

test("parses lists and shallow maps", () => {
  const parsed = parseFrontmatter("---\nallowed-tools:\n  - Read\n  - Grep\nmetadata:\n  owner: tests\n---\n");
  assert.deepEqual(parsed.data["allowed-tools"], ["Read", "Grep"]);
  assert.deepEqual(parsed.data.metadata, { owner: "tests" });
});

test("reports unterminated frontmatter", () => {
  const parsed = parseFrontmatter("---\nname: x\ndescription: y\n");
  assert.equal(parsed.closed, false);
  assert.match(parsed.error.message, /not terminated/);
});

test("reports duplicate keys and unsupported nesting", () => {
  const duplicate = parseFrontmatter("---\nname: a\nname: b\n---\n");
  assert.ok(duplicate.errors.some((error) => /duplicate key/.test(error.message)));
  const nested = parseFrontmatter("---\nweird:\n  - a\n  b: c\n---\n");
  assert.ok(nested.errors.some((error) => /unsupported nested/.test(error.message)));
});

test("absent frontmatter is reported, not guessed", () => {
  const parsed = parseFrontmatter("# Just a body\n");
  assert.equal(parsed.present, false);
});

// ------------------------------------------------------------------ rules
test("a well-formed skill is clean", () => {
  const root = workspace();
  const dir = makeSkill(root, "good-skill", GOOD, "# Body\n\nSee `references/notes.md`.\n", {
    "references/notes.md": "notes\n",
  });
  const file = join(dir, "SKILL.md");
  const text = readFileSync(file, "utf8");
  const frontmatter = parseFrontmatter(text);
  const result = lintSkill({ file, dir, text, frontmatter, body: text.slice(text.indexOf("---", 4) + 3) });
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.score, 100);
  assert.equal(result.ok, true);
});

test("missing frontmatter is an error", () => {
  const root = workspace();
  const dir = makeSkill(root, "no-frontmatter", null, "# Body\n");
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const frontmatter = parseFrontmatter(text);
  const result = lintSkill({ file: "no-frontmatter/SKILL.md", dir, text, frontmatter, body: text });
  assert.ok(result.diagnostics.some((item) => item.ruleId === "FM001"));
  assert.equal(result.ok, false);
});

test("name format, length and directory mismatch are reported", () => {
  const root = workspace();
  const dir = makeSkill(root, "wrong-dir", "name: Bad_Name\ndescription: Use this skill when testing name validation rules now.");
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const frontmatter = parseFrontmatter(text);
  const result = lintSkill({ file: "wrong-dir/SKILL.md", dir, text, frontmatter, body: "body" });
  const ids = result.diagnostics.map((item) => item.ruleId);
  assert.ok(ids.includes("NAME002"));
  assert.ok(ids.includes("NAME003"));

  const longName = "a".repeat(65);
  const long = makeSkill(root, longName, `name: ${longName}\ndescription: Use this skill when testing an overlong skill name value.`);
  const longText = readFileSync(join(long, "SKILL.md"), "utf8");
  const longResult = lintSkill({ file: "x/SKILL.md", dir: long, text: longText, frontmatter: parseFrontmatter(longText), body: "body" });
  assert.ok(longResult.diagnostics.some((item) => item.ruleId === "NAME004"));
});

test("description length rules", () => {
  const root = workspace();
  const short = makeSkill(root, "short-desc", "name: short-desc\ndescription: Tiny.");
  const shortText = readFileSync(join(short, "SKILL.md"), "utf8");
  assert.ok(lintSkill({ file: "x", dir: short, text: shortText, frontmatter: parseFrontmatter(shortText), body: "body" })
    .diagnostics.some((item) => item.ruleId === "DESC002"));

  const long = makeSkill(root, "long-desc", `name: long-desc\ndescription: ${"x".repeat(1025)}`);
  const longText = readFileSync(join(long, "SKILL.md"), "utf8");
  assert.ok(lintSkill({ file: "x", dir: long, text: longText, frontmatter: parseFrontmatter(longText), body: "body" })
    .diagnostics.some((item) => item.ruleId === "DESC003"));
});

test("broken and escaping references are reported", () => {
  const root = workspace();
  const dir = makeSkill(root, "ref-skill", "name: ref-skill\ndescription: Use this skill when checking reference handling in fixtures.", "# Body\n\n[missing](references/nope.md)\n");
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const result = lintSkill({ file: "ref-skill/SKILL.md", dir, text, frontmatter: parseFrontmatter(text), body: text.slice(text.indexOf("---", 4) + 3) });
  assert.ok(result.diagnostics.some((item) => item.ruleId === "REF001"));

  const escape = makeSkill(root, "escape-skill", "name: escape-skill\ndescription: Use this skill when checking path traversal handling now.", "# Body\n\n[up](../outside.md)\n");
  const escapeText = readFileSync(join(escape, "SKILL.md"), "utf8");
  const escapeResult = lintSkill({ file: "escape-skill/SKILL.md", dir: escape, text: escapeText, frontmatter: parseFrontmatter(escapeText), body: escapeText.slice(escapeText.indexOf("---", 4) + 3) });
  assert.ok(escapeResult.diagnostics.some((item) => item.ruleId === "REF002"));
});

test("unknown keys warn but do not fail", () => {
  const root = workspace();
  const dir = makeSkill(root, "unknown-key", "name: unknown-key\ndescription: Use this skill when checking unknown frontmatter keys in fixtures.\nfoo: bar");
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const result = lintSkill({ file: "x", dir, text, frontmatter: parseFrontmatter(text), body: "body" });
  const item = result.diagnostics.find((entry) => entry.ruleId === "META001");
  assert.ok(item);
  assert.equal(item.severity, "warning");
  assert.equal(result.ok, true);
});

test("empty body and byte budgets are enforced", () => {
  const root = workspace();
  const dir = makeSkill(root, "empty-body", "name: empty-body\ndescription: Use this skill when checking that an empty body is rejected.", "");
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const result = lintSkill({ file: "x", dir, text, frontmatter: parseFrontmatter(text), body: "" });
  assert.ok(result.diagnostics.some((item) => item.ruleId === "BODY001"));

  const big = makeSkill(root, "big-body", "name: big-body\ndescription: Use this skill when checking the body byte budget behaviour.");
  const bigText = readFileSync(join(big, "SKILL.md"), "utf8");
  const bigResult = lintSkill({ file: "x", dir: big, text: bigText, frontmatter: parseFrontmatter(bigText), body: "x".repeat(500) }, { maxBytes: 100 });
  assert.ok(bigResult.diagnostics.some((item) => item.ruleId === "BODY002"));
});

test("duplicate names across a scan are errors on every copy", () => {
  const root = workspace();
  makeSkill(root, "dup-one", "name: shared-name\ndescription: Use this skill when testing duplicate detection across fixtures.");
  makeSkill(root, "dup-two", "name: shared-name\ndescription: Use this skill when testing duplicate detection across fixtures.");
  const report = lintPaths([root]);
  assert.equal(report.scanned, 2);
  assert.ok(report.results.every((result) => result.diagnostics.some((item) => item.ruleId === "DUPE001")));
  assert.ok(report.errors >= 2);
});

test("discovery skips vendor directories and finds nested skills", () => {
  const root = workspace();
  makeSkill(root, "nested/deep-skill", "name: deep-skill\ndescription: Use this skill when testing recursive discovery of nested skills.");
  makeSkill(root, "node_modules/ignored", "name: ignored\ndescription: Use this skill when testing that vendor trees are skipped by discovery.");
  const files = discoverSkills([root]);
  assert.equal(files.length, 1);
  assert.match(files[0], /deep-skill/);
});

test("no skills found is an error unless allowed", () => {
  const root = workspace();
  assert.throws(() => lintPaths([root]), (error) => error.code === "ENOSKILLS");
  const report = lintPaths([root], { allowEmpty: true });
  assert.equal(report.scanned, 0);
});

// ------------------------------------------------------------------ reports and CLI
function reportFor(root) {
  return lintPaths([root]);
}

test("text report summarises errors and scores", () => {
  const root = workspace();
  makeSkill(root, "broken", "name: Broken\ndescription: Too short.");
  const text = formatText(reportFor(root));
  assert.match(text, /skilllint 0\.1\.0/);
  assert.match(text, /FAIL/);
  assert.match(text, /NAME002/);
  assert.match(text, /average score/);
});

test("JSON report is serialisable and carries the rule table", () => {
  const root = workspace();
  makeSkill(root, "json-skill", "name: json-skill\ndescription: Use this skill when checking the JSON report shape in tests.");
  const report = JSON.parse(formatJson(reportFor(root)));
  assert.equal(report.scanned, 1);
  assert.equal(report.errors, 0);
  assert.ok(report.results[0].diagnostics.length === 0);
});

test("SARIF report is 2.1.0 with rule metadata and locations", () => {
  const root = workspace();
  makeSkill(root, "sarif-skill", "name: Bad Name\ndescription: Use this skill when checking SARIF output generation in tests.");
  const sarif = JSON.parse(formatSarif(reportFor(root)));
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs[0].tool.driver.name, "skilllint");
  assert.ok(sarif.runs[0].results.length > 0);
  const result = sarif.runs[0].results[0];
  assert.equal(result.level, "error");
  assert.ok(result.locations[0].physicalLocation.artifactLocation.uri.endsWith("SKILL.md"));
  assert.ok(sarif.runs[0].tool.driver.rules.some((rule) => rule.id === "NAME002"));
});

test("CLI parses options and rejects unknown flags", () => {
  assert.deepEqual(parseArgs(["--format", "json", "skills"]), {
    paths: ["skills"], format: "json", strict: false, maxBytes: undefined, maxWords: undefined,
    exclude: [], allowEmpty: false, color: undefined, quiet: false, sarif: undefined, help: false, version: false,
  });
  assert.throws(() => parseArgs(["--nope"]), /unknown option/);
  assert.throws(() => parseArgs(["--format", "xml"]), /unknown format/);
});

function sink() {
  let output = "";
  return { write: (chunk) => { output += chunk; }, get: () => output };
}

test("CLI exit codes follow errors and --strict", () => {
  const root = workspace();
  makeSkill(root, "clean-skill", "name: clean-skill\ndescription: Use this skill when checking CLI success exit codes in tests.");
  const stdout = sink();
  const stderr = sink();
  assert.equal(run([root], { stdout, stderr }), 0);
  assert.match(stdout.get(), /clean/);

  const warning = workspace();
  makeSkill(warning, "warn-skill", "name: warn-skill\ndescription: Use this skill when checking strict mode in tests.\nfoo: bar");
  assert.equal(run([warning], { stdout: sink(), stderr: sink() }), 0);
  assert.equal(run([warning, "--strict"], { stdout: sink(), stderr: sink() }), 1);

  const broken = workspace();
  makeSkill(broken, "bad", "name: Bad\ndescription: too short");
  assert.equal(run([broken], { stdout: sink(), stderr: sink() }), 1);
});

test("CLI writes SARIF and supports --allow-empty", () => {
  const root = workspace();
  makeSkill(root, "sarif-cli", "name: sarif-cli\ndescription: Use this skill when checking CLI SARIF file output in tests.");
  const target = join(root, "out.sarif");
  const stdout = sink();
  const code = run([root, "--sarif", target, "--format", "json"], { stdout, stderr: sink() });
  assert.equal(code, 0);
  const sarif = JSON.parse(readFileSync(target, "utf8"));
  assert.equal(sarif.version, "2.1.0");
  assert.equal(run([workspace(), "--allow-empty"], { stdout: sink(), stderr: sink() }), 0);
  assert.equal(run([workspace()], { stdout: sink(), stderr: sink() }), 2);
});

test("CLI help and version", () => {
  const help = sink();
  assert.equal(run(["--help"], { stdout: help, stderr: sink() }), 0);
  assert.match(help.get(), /Usage/);
  const version = sink();
  assert.equal(run(["--version"], { stdout: version, stderr: sink() }), 0);
  assert.match(version.get(), /0\.1\.0/);
});

test("template placeholders are not treated as missing files", () => {
  const root = workspace();
  const dir = makeSkill(
    root, "placeholder-skill",
    "name: placeholder-skill\ndescription: Use this skill when checking that template placeholders are ignored by reference checks.",
    "# Body\n\nSee `references/{sub-skill-id}.md` and `scripts/<file>` for the pattern.\n",
  );
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const result = lintSkill({ file: "x", dir, text, frontmatter: parseFrontmatter(text), body: text.slice(text.indexOf("---", 4) + 3) });
  assert.equal(result.diagnostics.filter((item) => item.ruleId === "REF001").length, 0);
});

test("metadata may hold opaque nested structures", () => {
  const root = workspace();
  const dir = makeSkill(
    root, "meta-skill",
    "name: meta-skill\ndescription: Use this skill when checking that nested metadata is accepted without a warning.\nmetadata:\n  - a\n  b: c",
  );
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const result = lintSkill({ file: "x", dir, text, frontmatter: parseFrontmatter(text), body: "body" });
  assert.equal(result.diagnostics.filter((item) => item.ruleId === "META002").length, 0);
});

test("rule table has unique ids and severities", () => {
  const ids = Object.keys(RULES);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => ["error", "warning"].includes(RULES[id].severity)));
});
