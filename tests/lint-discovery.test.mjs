import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as publicApi from "../src/index.mjs";
import { discoverSkills, lintPaths, SKIP_DIRS } from "../src/lint.mjs";

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "skilllint-lint-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function createSkill(root, relDir, name, extra = "") {
  const dir = join(root, relDir);
  mkdirSync(dir, { recursive: true });
  const content = `---\nname: ${name}\ndescription: Valid skill description used for discovery and traversal tests.\n${extra}---\n# ${name}\n\nInstructions here.\n`;
  const file = join(dir, "SKILL.md");
  writeFileSync(file, content, "utf8");
  return { dir, file };
}

describe("public API surface (src/index.mjs)", () => {
  test("re-exports all documented functions and constants", () => {
    assert.equal(typeof publicApi.lintPaths, "function");
    assert.equal(typeof publicApi.discoverSkills, "function");
    assert.equal(typeof publicApi.lintSkill, "function");
    assert.equal(typeof publicApi.parseFrontmatter, "function");
    assert.equal(typeof publicApi.formatReport, "function");
    assert.equal(typeof publicApi.formatText, "function");
    assert.equal(typeof publicApi.formatJson, "function");
    assert.equal(typeof publicApi.formatSarif, "function");
    assert.equal(typeof publicApi.RULES, "object");
    assert.equal(publicApi.VERSION, "0.1.0");
  });
});

describe("discoverSkills & walk — symlink safety, SKIP_DIRS, exclude, and mocked FS faults", () => {
  test("never follows directory junctions/symlinks passed directly or nested inside tree", (t) => {
    const root = makeTempDir(t);
    const outside = makeTempDir(t);
    createSkill(outside, "external-skill", "external-skill");
    createSkill(root, "real-skill", "real-skill");

    // 1. Nested junction pointing outside workspace
    const nestedJunction = join(root, "linked-external");
    symlinkSync(outside, nestedJunction, "junction");

    // 2. Cyclic junction pointing back to root
    const cyclicJunction = join(root, "real-skill", "cycle");
    symlinkSync(root, cyclicJunction, "junction");

    const insideRoot = discoverSkills([root]);
    assert.equal(insideRoot.length, 1);
    assert.match(insideRoot[0], /real-skill[\\/]SKILL\.md$/);

    // 3. Passing the symlink/junction path directly to discoverSkills must return [] without traversing outside
    const directLink = discoverSkills([nestedJunction]);
    assert.deepEqual(directLink, []);
  });

  test("skips all SKIP_DIRS and supports cross-platform forward-slash --exclude patterns", (t) => {
    const root = makeTempDir(t);
    for (const skipped of SKIP_DIRS) {
      createSkill(root, `${skipped}/hidden-skill`, "hidden-skill");
    }
    createSkill(root, "packages/alpha/my-skill", "my-skill");
    createSkill(root, "packages/experimental/exp-skill", "exp-skill");
    const directSkill = createSkill(root, "standalone-skill", "standalone-skill");

    const discovered = discoverSkills([root, directSkill.file], {
      exclude: ["packages/experimental"],
    });
    assert.equal(discovered.length, 2);
    assert.ok(discovered.some((f) => f.includes("my-skill")));
    assert.ok(discovered.some((f) => f.includes("standalone-skill")));
  });

  test("handles mocked broken/file symlinks, cyclic walks, and EACCES permission errors deterministically", () => {
    const enoent = Object.assign(new Error("no such file"), { code: "ENOENT" });
    const eacces = Object.assign(new Error("permission denied"), { code: "EACCES" });

    // Direct symlinked SKILL.md passed to discoverSkills -> skipped via lstatSync().isSymbolicLink()
    const mockSymlinkFs = {
      lstatSync() {
        return {
          isSymbolicLink: () => true,
          isFile: () => false,
          isDirectory: () => false,
        };
      },
      readdirSync() {
        throw new Error("must not read symlinked directory");
      },
      readFileSync() {
        throw new Error("must not read symlinked file");
      },
    };
    assert.deepEqual(discoverSkills(["/virtual/link/SKILL.md"], { fs: mockSymlinkFs }), []);

    // EACCES on direct target path surfaces permission error (not misleading ENOENT)
    const mockDeniedFs = {
      lstatSync() {
        throw eacces;
      },
      readdirSync() {
        return [];
      },
      readFileSync() {
        return "";
      },
    };
    assert.throws(
      () => discoverSkills(["/virtual/protected"], { fs: mockDeniedFs }),
      (err) => err.code === "EACCES",
    );

    // ENOENT on direct target path throws coded ENOENT
    const mockMissingFs = {
      lstatSync() {
        throw enoent;
      },
      readdirSync() {
        return [];
      },
      readFileSync() {
        return "";
      },
    };
    assert.throws(
      () => discoverSkills(["/virtual/missing"], { fs: mockMissingFs }),
      (err) => err.code === "ENOENT" && /path does not exist/.test(err.message),
    );

    // Unreadable directory during recursive walk is skipped gracefully without crashing
    let rootStatCalled = false;
    const mockWalkFs = {
      lstatSync() {
        rootStatCalled = true;
        return {
          isSymbolicLink: () => false,
          isFile: () => false,
          isDirectory: () => true,
        };
      },
      readdirSync() {
        throw eacces;
      },
      readFileSync() {
        return "";
      },
    };
    assert.deepEqual(discoverSkills(["/virtual/unreadable-dir"], { fs: mockWalkFs }), []);
    assert.equal(rootStatCalled, true);

    // Unreadable SKILL.md during lintPaths surfaces clear read error with preserved code
    const mockUnreadableSkillFs = {
      lstatSync() {
        return {
          isSymbolicLink: () => false,
          isFile: () => true,
          isDirectory: () => false,
        };
      },
      readdirSync() {
        return [];
      },
      readFileSync() {
        throw eacces;
      },
    };
    assert.throws(
      () => lintPaths(["/virtual/unreadable/SKILL.md"], { fs: mockUnreadableSkillFs }),
      (err) => err.code === "EACCES" && /cannot read/i.test(err.message),
    );
  });

  test("validates paths argument contracts and displayPath formatting inside and outside cwd", (t) => {
    const root = makeTempDir(t);
    const otherCwd = makeTempDir(t);
    createSkill(root, "outside-cwd-skill", "outside-cwd-skill");

    const reportOutside = lintPaths([root], { cwd: otherCwd });
    assert.equal(reportOutside.scanned, 1);
    assert.ok(!reportOutside.results[0].file.includes("\\"), "displayPath must use POSIX slashes even outside cwd");
    assert.match(reportOutside.results[0].file, /outside-cwd-skill\/SKILL\.md$/);

    assert.throws(() => discoverSkills(null), TypeError);
    assert.throws(() => discoverSkills([""]), TypeError);
    assert.throws(() => discoverSkills([root], { exclude: "not-an-array" }), TypeError);
    assert.throws(() => lintPaths([root], { maxBytes: -10 }), RangeError);
  });
});
