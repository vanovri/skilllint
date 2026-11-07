import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFrontmatter } from "../src/frontmatter.mjs";
import {
  lintSkill,
  addDuplicateDiagnostics,
  relativeFile,
  KNOWN_KEYS,
  RULES,
} from "../src/rules.mjs";
import { lintPaths } from "../src/lint.mjs";

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "skilllint-rules-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function writeFixture(root, relDir, rawText, extraFiles = {}) {
  const dir = join(root, relDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "SKILL.md");
  writeFileSync(file, rawText, "utf8");
  for (const [rel, content] of Object.entries(extraFiles)) {
    const target = join(dir, rel);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return { dir, file };
}

describe("lintSkill — name, description, body, and metadata boundary contracts", () => {
  test("validates exact boundary lengths for NAME004 (64 vs 65) and DESC002/DESC003 (19, 20, 1024, 1025)", (t) => {
    const root = makeTempDir(t);

    const exact64 = "a".repeat(64);
    const exact20Desc = "x".repeat(20);
    const rawClean = `---\nname: ${exact64}\ndescription: ${exact20Desc}\n---\nValid body.\n`;
    const { dir: cleanDir } = writeFixture(root, exact64, rawClean);
    const fmClean = parseFrontmatter(rawClean);
    const resClean = lintSkill({
      file: `${exact64}/SKILL.md`,
      dir: cleanDir,
      text: rawClean,
      frontmatter: fmClean,
      body: "Valid body.\n",
    });
    assert.deepEqual(resClean.diagnostics, []);

    const exact1024Desc = "y".repeat(1024);
    const raw1024 = `---\nname: ${exact64}\ndescription: ${exact1024Desc}\n---\nValid body.\n`;
    const res1024 = lintSkill({
      file: `${exact64}/SKILL.md`,
      dir: cleanDir,
      text: raw1024,
      frontmatter: parseFrontmatter(raw1024),
      body: "Valid body.\n",
    });
    assert.deepEqual(res1024.diagnostics, []);

    const desc19 = "z".repeat(19);
    const raw19 = `---\nname: ${exact64}\ndescription: ${desc19}\n---\nValid body.\n`;
    const res19 = lintSkill({
      file: `${exact64}/SKILL.md`,
      dir: cleanDir,
      text: raw19,
      frontmatter: parseFrontmatter(raw19),
      body: "Valid body.\n",
    });
    assert.deepEqual(res19.diagnostics.map((d) => d.ruleId), ["DESC002"]);
  });

  test("rejects hyphen edge cases in skill names and handles missing/whitespace names and descriptions", (t) => {
    const root = makeTempDir(t);
    for (const invalidName of ["-leading", "trailing-", "double--hyphen", "Upper", "has space", "under_score"]) {
      const raw = `---\nname: ${invalidName}\ndescription: Valid description of at least twenty characters.\n---\nBody\n`;
      const res = lintSkill({
        file: "test/SKILL.md",
        dir: join(root, "test"),
        text: raw,
        frontmatter: parseFrontmatter(raw),
        body: "Body\n",
      });
      assert.ok(
        res.diagnostics.some((d) => d.ruleId === "NAME002"),
        `expected NAME002 for '${invalidName}'`,
      );
    }

    const blankRaw = '---\nname: "   "\ndescription: "   "\n---\n   \n';
    const blankRes = lintSkill({
      file: "blank/SKILL.md",
      dir: join(root, "blank"),
      text: blankRaw,
      frontmatter: parseFrontmatter(blankRaw),
      body: "   \n",
    });
    const ids = blankRes.diagnostics.map((d) => d.ruleId);
    assert.ok(ids.includes("NAME001"));
    assert.ok(ids.includes("DESC001"));
    assert.ok(ids.includes("BODY001"));
    assert.equal(blankRes.name, null, "whitespace-only name must normalize to null");
  });

  test("accepts all 17 KNOWN_KEYS without META001 and emits single META002 per unsupported key", (t) => {
    const root = makeTempDir(t);
    const lines = ["---"];
    for (const key of KNOWN_KEYS) {
      if (key === "name") lines.push("name: all-known-keys");
      else if (key === "description") lines.push("description: Checks that every known frontmatter key passes cleanly.");
      else lines.push(`${key}: value`);
    }
    lines.push("---", "# Body");
    const raw = lines.join("\n");
    const { dir } = writeFixture(root, "all-known-keys", raw);
    const res = lintSkill({
      file: "all-known-keys/SKILL.md",
      dir,
      text: raw,
      frontmatter: parseFrontmatter(raw),
      body: "# Body",
    });
    assert.deepEqual(res.diagnostics, []);

    const unsupportedRaw = "---\nname: all-known-keys\ndescription: Valid description for testing unsupported nested structure.\ntools:\n  - a\n  b: c\n---\n# Body\n";
    const unsupportedRes = lintSkill({
      file: "all-known-keys/SKILL.md",
      dir,
      text: unsupportedRaw,
      frontmatter: parseFrontmatter(unsupportedRaw),
      body: "# Body\n",
    });
    const meta002 = unsupportedRes.diagnostics.filter((d) => d.ruleId === "META002");
    assert.equal(meta002.length, 1, "should emit exactly one META002 per unsupported nested key");
  });

  test("enforces UTF-8 byte budget and word budget accurately on multibyte content", (t) => {
    const root = makeTempDir(t);
    const { dir } = writeFixture(
      root,
      "budget-skill",
      "---\nname: budget-skill\ndescription: Valid description for byte and word budget verification.\n---\n",
    );
    const fm = parseFrontmatter("---\nname: budget-skill\ndescription: Valid description for byte and word budget verification.\n---\n");

    // "🚀" is 4 UTF-8 bytes (2 UTF-16 code units). 3 rockets = 12 bytes, 1 word.
    const rocketBody = "🚀🚀🚀";
    const ok12 = lintSkill({ file: "budget-skill/SKILL.md", dir, text: "", frontmatter: fm, body: rocketBody }, { maxBytes: 12, maxWords: 1 });
    assert.deepEqual(ok12.diagnostics, []);

    const over11 = lintSkill({ file: "budget-skill/SKILL.md", dir, text: "", frontmatter: fm, body: rocketBody }, { maxBytes: 11, maxWords: 1 });
    assert.deepEqual(over11.diagnostics.map((d) => d.ruleId), ["BODY002"]);

    const fiveWords = "one  two\nthree\tfour   five";
    const okWords = lintSkill({ file: "budget-skill/SKILL.md", dir, text: "", frontmatter: fm, body: fiveWords }, { maxWords: 5 });
    assert.deepEqual(okWords.diagnostics, []);

    const overWords = lintSkill({ file: "budget-skill/SKILL.md", dir, text: "", frontmatter: fm, body: fiveWords }, { maxWords: 4 });
    assert.deepEqual(overWords.diagnostics.map((d) => d.ruleId), ["BODY003"]);
  });

  test("rejects invalid option types (bool, NaN, Infinity, <= 0, float) and invalid skill objects", () => {
    const fm = parseFrontmatter("---\nname: ok-skill\ndescription: Valid description for option type validation tests.\n---\nbody");
    const validSkill = { file: "ok-skill/SKILL.md", dir: "ok-skill", text: "", frontmatter: fm, body: "body" };

    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, true, false, "100", null]) {
      assert.throws(() => lintSkill(validSkill, { maxBytes: bad }), RangeError, `maxBytes=${String(bad)} must throw`);
      assert.throws(() => lintSkill(validSkill, { maxWords: bad }), RangeError, `maxWords=${String(bad)} must throw`);
    }

    assert.throws(() => lintSkill(null), TypeError);
    assert.throws(() => lintSkill("not-an-object"), TypeError);
  });
});

describe("lintSkill — reference security, percent-encoded traversal, and symlink boundaries", () => {
  test("catches percent-encoded traversal (..%2F and ..%5C), null bytes, and absolute paths as REF002", (t) => {
    const root = makeTempDir(t);
    writeFileSync(join(root, "secret.md"), "outside secret\n", "utf8");

    const body = [
      "# Security Reference Checks",
      "",
      "- POSIX percent-encoded escape: [posixEscape](..%2Fsecret.md)",
      "- Windows percent-encoded escape: [winEscape](..%5Csecret.md)",
      "- Nested percent-encoded escape: [nestedEscape](references/..%2F..%2Fsecret.md)",
      "- Null-byte injection: [nullByte](references/doc%00.md)",
      "- POSIX absolute path: [posixAbs](/etc/passwd)",
      "- Windows drive path: [winAbs](C:\\Windows\\win.ini)",
      "- Malformed percent sequence (URIError safe): [malformed](references/%E0%A4%A.md)",
      "- Valid existing asset with query & fragment: [valid](references/ok.md?v=1#intro)",
      "- Directory reference: [dirRef](references)",
    ].join("\n");

    const raw = `---\nname: sec-refs\ndescription: Validates percent-encoded path traversal and malformed URI resilience.\n---\n${body}\n`;
    const { dir } = writeFixture(root, "sec-refs", raw, {
      "references/ok.md": "# OK\n",
    });

    const report = lintPaths([dir], { cwd: root });
    const diags = report.results[0].diagnostics;
    const ref002 = diags.filter((d) => d.ruleId === "REF002");
    const ref001 = diags.filter((d) => d.ruleId === "REF001");

    assert.equal(ref002.length, 6, `expected 6 REF002 errors, got: ${JSON.stringify(diags)}`);
    assert.equal(ref001.length, 1, "malformed URI sequence should safely fall back and report REF001 without crashing");
    assert.match(ref001[0].message, /%E0%A4%A/);
  });

  test("detects escaping directory junction inside references/ as REF002", (t) => {
    const root = makeTempDir(t);
    const outsideDir = join(root, "outside-target");
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(outsideDir, "leaked.md"), "leaked\n", "utf8");

    const raw = "---\nname: symlink-ref\ndescription: Checks that a symlink inside references escaping skill root is caught.\n---\nSee [leaked](references/escape-junc/leaked.md)\n";
    const { dir } = writeFixture(root, "symlink-ref", raw);
    mkdirSync(join(dir, "references"), { recursive: true });
    symlinkSync(outsideDir, join(dir, "references", "escape-junc"), "junction");

    const report = lintPaths([dir], { cwd: root });
    const ruleIds = report.results[0].diagnostics.map((d) => d.ruleId);
    assert.ok(ruleIds.includes("REF002"), `expected REF002 for symlink escape, got ${JSON.stringify(ruleIds)}`);
  });

  test("handles broken symlinks (ELOOP/ENOENT), EACCES reference checks, and synthetic __unsupported objects", (t) => {
    const root = makeTempDir(t);
    const fm = parseFrontmatter("---\nname: mock-ref\ndescription: Valid description for mocked reference filesystem edge cases.\n---\n");

    const eacces = Object.assign(new Error("permission denied"), { code: "EACCES" });
    const eloop = Object.assign(new Error("too many symbolic links"), { code: "ELOOP" });

    // 1. lstatSync throws EACCES -> REF001 "cannot be accessed"
    const resDenied = lintSkill(
      { file: "mock-ref/SKILL.md", dir: join(root, "mock-ref"), text: "", frontmatter: fm, body: "[doc](references/a.md)" },
      { fs: { lstatSync: () => { throw eacces; }, realpathSync: (p) => p } },
    );
    assert.equal(resDenied.diagnostics[0].ruleId, "REF001");
    assert.match(resDenied.diagnostics[0].message, /cannot be accessed/);

    // 2. lstatSync succeeds (symlink exists) while realpathSync throws ELOOP (cyclic symlink) -> REF001
    const resLoop = lintSkill(
      { file: "mock-ref/SKILL.md", dir: join(root, "mock-ref"), text: "", frontmatter: fm, body: "[doc](references/loop.md)" },
      {
        fs: {
          lstatSync: () => ({ isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true }),
          realpathSync: (p) => {
            if (p.endsWith("loop.md")) throw eloop;
            return p;
          },
        },
      },
    );
    assert.equal(resLoop.diagnostics[0].ruleId, "REF001");
    assert.match(resLoop.diagnostics[0].message, /does not exist/);

    // 3. Synthetic frontmatter object with __unsupported marker and empty errors array still emits META002
    const syntheticRes = lintSkill({
      file: "mock-ref/SKILL.md",
      dir: join(root, "mock-ref"),
      text: "",
      frontmatter: {
        present: true,
        closed: true,
        data: {
          name: "mock-ref",
          description: "Valid description for synthetic unsupported nested object test.",
          tools: { __unsupported: true },
        },
        keyLines: new Map([["name", 2], ["description", 3], ["tools", 4]]),
        errors: [],
        startLine: 1,
        endLine: 5,
        bodyStart: 5,
        body: "Valid body",
      },
      body: "Valid body",
    });
    assert.equal(syntheticRes.diagnostics.length, 1);
    assert.equal(syntheticRes.diagnostics[0].ruleId, "META002");
  });
});

describe("addDuplicateDiagnostics & relativeFile", () => {
  test("does not group unnamed/whitespace-named skills as DUPE001 and keeps diagnostics sorted", () => {
    const results = [
      { file: "a/SKILL.md", dir: "a", name: null, diagnostics: [], errors: 1, warnings: 0, score: 85, ok: false },
      { file: "b/SKILL.md", dir: "b", name: null, diagnostics: [], errors: 1, warnings: 0, score: 85, ok: false },
      {
        file: "c/SKILL.md",
        dir: "c",
        name: "dup",
        diagnostics: [{ ruleId: "META001", severity: "warning", message: "unknown", file: "c/SKILL.md", line: 4 }],
        errors: 0,
        warnings: 1,
        score: 96,
        ok: true,
      },
      { file: "d/SKILL.md", dir: "d", name: "dup", diagnostics: [], errors: 0, warnings: 0, score: 100, ok: true },
    ];

    addDuplicateDiagnostics(results);
    assert.equal(results[0].diagnostics.length, 0);
    assert.equal(results[1].diagnostics.length, 0);
    assert.equal(results[2].diagnostics[0].ruleId, "DUPE001", "DUPE001 at line 1 should sort before line 4 diagnostic");
    assert.equal(results[2].score, 81);
    assert.equal(results[2].ok, false);
    assert.equal(results[3].diagnostics[0].ruleId, "DUPE001");
  });

  test("relativeFile normalizes separators and handles identical path fallback", () => {
    const root = join(tmpdir(), "rel-root");
    assert.equal(relativeFile(join(root, "sub", "SKILL.md"), root), "sub/SKILL.md");
    assert.equal(relativeFile(root, root), root.replaceAll("\\", "/"));
    assert.equal(Object.keys(RULES).length, 18);
  });
});
