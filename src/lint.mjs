import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseFrontmatter } from "./frontmatter.mjs";
import { addDuplicateDiagnostics, lintSkill, relativeFile } from "./rules.mjs";

export const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "coverage",
  ".venv", "venv", "__pycache__", ".next", ".cache",
]);

function walk(root, exclude, found, visited) {
  let info;
  try {
    info = statSync(root);
  } catch {
    return;
  }
  if (info.isSymbolicLink()) return;
  if (info.isFile()) {
    if (basename(root) === "SKILL.md") found.add(resolve(root));
    return;
  }
  if (!info.isDirectory()) return;
  const real = resolve(root);
  if (visited.has(real)) return;
  visited.add(real);
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (exclude.some((pattern) => path.includes(pattern))) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path, exclude, found, visited);
    } else if (entry.isFile() && entry.name === "SKILL.md") {
      found.add(resolve(path));
    }
  }
}

export function discoverSkills(paths, options = {}) {
  const exclude = options.exclude ?? [];
  const found = new Set();
  for (const input of paths) {
    const target = resolve(input);
    let info;
    try {
      info = statSync(target);
    } catch {
      const error = new Error(`path does not exist: ${input}`);
      error.code = "ENOENT";
      throw error;
    }
    if (info.isFile() && basename(target) !== "SKILL.md") {
      const error = new Error(`expected a SKILL.md file or a directory: ${input}`);
      error.code = "EUSAGE";
      throw error;
    }
    walk(target, exclude, found, new Set());
  }
  return [...found].sort();
}

function displayPath(file, root) {
  const absolute = resolve(file);
  const base = resolve(root);
  if (absolute === base || absolute.startsWith(base + (process.platform === "win32" ? "\\" : "/"))) {
    return relativeFile(absolute, base);
  }
  return absolute.replaceAll("\\", "/");
}

export function lintPaths(paths, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const files = discoverSkills(paths, { exclude: options.exclude });
  if (files.length === 0 && !options.allowEmpty) {
    const error = new Error(`no SKILL.md files found under: ${paths.join(", ")}`);
    error.code = "ENOSKILLS";
    throw error;
  }
  const results = [];
  for (const file of files) {
    const dir = resolve(file, "..");
    const text = readFileSync(file, "utf8");
    const frontmatter = parseFrontmatter(text);
    const body = frontmatter.bodyStart === undefined ? "" : text.split(/\r?\n/).slice(frontmatter.bodyStart).join("\n");
    const skill = {
      file: displayPath(file, cwd),
      absoluteFile: file,
      dir,
      text,
      frontmatter,
      body,
    };
    results.push(lintSkill(skill, { maxBytes: options.maxBytes, maxWords: options.maxWords }));
  }
  addDuplicateDiagnostics(results);
  results.sort((left, right) => left.file.localeCompare(right.file));
  const errors = results.reduce((total, item) => total + item.errors, 0);
  const warnings = results.reduce((total, item) => total + item.warnings, 0);
  const score = results.length
    ? Math.round(results.reduce((total, item) => total + item.score, 0) / results.length)
    : 100;
  return {
    version: options.version ?? "0.1.0",
    scanned: results.length,
    errors,
    warnings,
    score,
    failed: results.filter((item) => !item.ok).length,
    results,
    options: {
      maxBytes: options.maxBytes ?? 100_000,
      maxWords: options.maxWords ?? 5000,
      strict: Boolean(options.strict),
    },
  };
}
