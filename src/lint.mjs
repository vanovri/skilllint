// @ts-check
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { parseFrontmatter } from "./frontmatter.mjs";
import {
  addDuplicateDiagnostics,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_WORDS,
  lintSkill,
  relativeFile,
  resolvePositiveIntegerOption,
  VERSION,
} from "./rules.mjs";

/**
 * @typedef {import("./rules.mjs").SkillLintResult} SkillLintResult
 *
 * @typedef {{
 *   lstatSync: typeof lstatSync,
 *   readdirSync: typeof readdirSync,
 *   readFileSync: typeof readFileSync,
 *   realpathSync: typeof realpathSync,
 * }} LintFsOps
 *
 * @typedef {{
 *   exclude?: string[] | undefined,
 *   fs?: Partial<LintFsOps> | undefined,
 * }} DiscoverOptions
 *
 * @typedef {{
 *   strict?: boolean | undefined,
 *   maxBytes?: number | undefined,
 *   maxWords?: number | undefined,
 *   exclude?: string[] | undefined,
 *   allowEmpty?: boolean | undefined,
 *   version?: string | undefined,
 *   cwd?: string | undefined,
 *   fs?: Partial<LintFsOps> | undefined,
 * }} LintPathsOptions
 *
 * @typedef {{
 *   version: string,
 *   scanned: number,
 *   errors: number,
 *   warnings: number,
 *   score: number,
 *   failed: number,
 *   results: SkillLintResult[],
 *   options: {
 *     maxBytes: number,
 *     maxWords: number,
 *     strict: boolean,
 *   },
 * }} LintReport
 */

export const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "coverage",
  ".venv", "venv", "__pycache__", ".next", ".cache",
]);

/** @type {LintFsOps} */
const DEFAULT_FS = {
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
};

const RECOVERABLE_WALK_CODES = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"]);

/**
 * Creates an `Error` with an attached POSIX/CLI `.code` identifier.
 * @param {string} message
 * @param {string} code
 * @returns {Error & { code: string }}
 */
function createCodedError(message, code) {
  const error = /** @type {Error & { code: string }} */ (new Error(message));
  error.code = code;
  return error;
}

/**
 * Checks whether a caught value is an `Error` carrying an optional `code`.
 * @param {unknown} error
 * @returns {error is Error & { code?: string }}
 */
function isCodedError(error) {
  return error instanceof Error;
}

/**
 * Resolves injected filesystem operations with standard Node `node:fs` defaults.
 * @param {Partial<LintFsOps> | undefined} customFs
 * @returns {LintFsOps}
 */
function resolveFsOps(customFs) {
  return {
    lstatSync: customFs?.lstatSync ?? DEFAULT_FS.lstatSync,
    readdirSync: customFs?.readdirSync ?? DEFAULT_FS.readdirSync,
    readFileSync: customFs?.readFileSync ?? DEFAULT_FS.readFileSync,
    realpathSync: customFs?.realpathSync ?? DEFAULT_FS.realpathSync,
  };
}

/**
 * Checks whether a candidate path matches any exclusion substring (across native and POSIX separators).
 * @param {string} candidatePath
 * @param {string[]} exclude
 * @returns {boolean}
 */
function isExcludedPath(candidatePath, exclude) {
  if (exclude.length === 0) return false;
  const posixCandidate = candidatePath.replaceAll("\\", "/");
  return exclude.some((pattern) => candidatePath.includes(pattern) || posixCandidate.includes(pattern));
}

/**
 * Validates `paths` and `exclude` inputs to discovery functions.
 * @param {unknown} paths
 * @param {unknown} exclude
 * @returns {string[]}
 */
function validateDiscoveryArgs(paths, exclude) {
  if (!Array.isArray(paths) || paths.some((item) => typeof item !== "string" || item.trim() === "")) {
    const error = /** @type {TypeError & { code?: string }} */ (
      new TypeError("paths must be an array of non-empty strings")
    );
    error.code = "EUSAGE";
    throw error;
  }
  if (exclude === undefined) return [];
  if (!Array.isArray(exclude) || exclude.some((item) => typeof item !== "string")) {
    const error = /** @type {TypeError & { code?: string }} */ (
      new TypeError("exclude must be an array of strings")
    );
    error.code = "EUSAGE";
    throw error;
  }
  return exclude;
}

/**
 * Recursively walks directories using `lstatSync` so symlinks are never dereferenced.
 * @param {string} root
 * @param {string[]} exclude
 * @param {Set<string>} found
 * @param {Set<string>} visited
 * @param {LintFsOps} fsOps
 * @returns {void}
 */
function walk(root, exclude, found, visited, fsOps) {
  let info;
  try {
    info = fsOps.lstatSync(root);
  } catch (error) {
    if (isCodedError(error) && error.code && RECOVERABLE_WALK_CODES.has(error.code)) {
      return;
    }
    throw error;
  }
  if (info.isSymbolicLink()) return;
  if (info.isFile()) {
    if (basename(root) === "SKILL.md" && !isExcludedPath(root, exclude)) {
      found.add(resolve(root));
    }
    return;
  }
  if (!info.isDirectory()) return;

  const normalizedRoot = resolve(root);
  if (visited.has(normalizedRoot)) return;
  visited.add(normalizedRoot);

  let entries;
  try {
    entries = fsOps.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (isCodedError(error) && error.code && RECOVERABLE_WALK_CODES.has(error.code)) {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const entryPath = join(root, entry.name);
    if (isExcludedPath(entryPath, exclude)) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(entryPath, exclude, found, visited, fsOps);
    } else if (entry.isFile() && entry.name === "SKILL.md") {
      found.add(resolve(entryPath));
    }
  }
}

/**
 * Discovers all `SKILL.md` files under the supplied paths without following symlinks.
 * @param {string[]} paths
 * @param {DiscoverOptions} [options]
 * @returns {string[]}
 */
export function discoverSkills(paths, options = {}) {
  const exclude = validateDiscoveryArgs(paths, options.exclude);
  const fsOps = resolveFsOps(options.fs);
  /** @type {Set<string>} */
  const found = new Set();

  for (const input of paths) {
    const target = resolve(input);
    let info;
    try {
      info = fsOps.lstatSync(target);
    } catch (error) {
      if (isCodedError(error) && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
        throw createCodedError(`path does not exist: ${input}`, "ENOENT");
      }
      throw error;
    }
    if (info.isSymbolicLink()) {
      continue;
    }
    if (info.isFile() && basename(target) !== "SKILL.md") {
      throw createCodedError(`expected a SKILL.md file or a directory: ${input}`, "EUSAGE");
    }
    walk(target, exclude, found, new Set(), fsOps);
  }
  return [...found].sort();
}

/**
 * Formats a file path relative to `root` (with POSIX slashes) when contained, or absolute POSIX otherwise.
 * @param {string} file
 * @param {string} root
 * @returns {string}
 */
function displayPath(file, root) {
  const absolute = resolve(file);
  const base = resolve(root);
  const basePrefix = base.endsWith(sep) ? base : base + sep;
  if (absolute === base || absolute.startsWith(basePrefix)) {
    return relativeFile(absolute, base);
  }
  return absolute.replaceAll("\\", "/");
}

/**
 * Reads a `SKILL.md` file as UTF-8, attaching path context on filesystem failure.
 * @param {string} file
 * @param {LintFsOps} fsOps
 * @returns {string}
 */
function readSkillText(file, fsOps) {
  try {
    return fsOps.readFileSync(file, "utf8");
  } catch (error) {
    if (isCodedError(error)) {
      throw createCodedError(`cannot read '${file}': ${error.message}`, error.code ?? "EIO");
    }
    throw error;
  }
}

/**
 * Discovers and lints all `SKILL.md` files across `paths`, returning an aggregated `LintReport`.
 * @param {string[]} paths
 * @param {LintPathsOptions} [options]
 * @returns {LintReport}
 */
export function lintPaths(paths, options = {}) {
  const maxBytes = resolvePositiveIntegerOption(options.maxBytes, DEFAULT_MAX_BYTES, "maxBytes");
  const maxWords = resolvePositiveIntegerOption(options.maxWords, DEFAULT_MAX_WORDS, "maxWords");
  const cwd = options.cwd ?? process.cwd();
  const fsOps = resolveFsOps(options.fs);
  const files = discoverSkills(paths, { exclude: options.exclude, fs: fsOps });

  if (files.length === 0 && !options.allowEmpty) {
    throw createCodedError(`no SKILL.md files found under: ${paths.join(", ")}`, "ENOSKILLS");
  }

  /** @type {SkillLintResult[]} */
  const results = [];
  for (const file of files) {
    const dir = resolve(file, "..");
    const text = readSkillText(file, fsOps);
    const frontmatter = parseFrontmatter(text);
    const body = frontmatter.body ?? "";
    const skill = {
      file: displayPath(file, cwd),
      absoluteFile: file,
      dir,
      text,
      frontmatter,
      body,
    };
    results.push(lintSkill(skill, { maxBytes, maxWords, fs: fsOps }));
  }

  addDuplicateDiagnostics(results);
  results.sort((left, right) => left.file.localeCompare(right.file));

  const errors = results.reduce((total, item) => total + item.errors, 0);
  const warnings = results.reduce((total, item) => total + item.warnings, 0);
  const score = results.length > 0
    ? Math.round(results.reduce((total, item) => total + item.score, 0) / results.length)
    : 100;

  return {
    version: options.version ?? VERSION,
    scanned: results.length,
    errors,
    warnings,
    score,
    failed: results.filter((item) => !item.ok).length,
    results,
    options: {
      maxBytes,
      maxWords,
      strict: Boolean(options.strict),
    },
  };
}
