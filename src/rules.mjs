// @ts-check
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/**
 * @typedef {import("./frontmatter.mjs").ParsedFrontmatter} ParsedFrontmatter
 * @typedef {import("./frontmatter.mjs").FrontmatterValue} FrontmatterValue
 * @typedef {"error" | "warning" | string} Severity
 * @typedef {keyof typeof RULES} RuleId
 *
 * @typedef {{
 *   ruleId: string,
 *   severity: Severity,
 *   message: string,
 *   file: string,
 *   line: number,
 * }} Diagnostic
 *
 * @typedef {{
 *   lstatSync: typeof lstatSync,
 *   realpathSync: typeof realpathSync,
 * }} ReferenceFsOps
 *
 * @typedef {{
 *   file: string,
 *   absoluteFile?: string,
 *   dir: string,
 *   text: string,
 *   frontmatter: ParsedFrontmatter,
 *   body: string,
 * }} SkillDocument
 *
 * @typedef {{
 *   maxBytes?: number | undefined,
 *   maxWords?: number | undefined,
 *   fs?: Partial<ReferenceFsOps> | undefined,
 * }} LintSkillOptions
 *
 * @typedef {{
 *   file: string,
 *   dir: string,
 *   name: string | null,
 *   diagnostics: Diagnostic[],
 *   errors: number,
 *   warnings: number,
 *   score: number,
 *   ok: boolean,
 * }} SkillLintResult
 */

export const VERSION = "0.1.0";

export const DEFAULT_MAX_BYTES = 100_000;
export const DEFAULT_MAX_WORDS = 5000;

export const KNOWN_KEYS = new Set([
  "name", "description", "license", "allowed-tools", "metadata",
  "version", "author", "model", "compatibility", "argument-hint",
  "disable-model-invocation", "agents", "departments", "user-invocable",
  "context", "hooks", "tools",
]);

/** @type {Record<string, { severity: "error" | "warning", summary: string }>} */
export const RULES = {
  FM001: { severity: "error", summary: "Missing YAML frontmatter." },
  FM002: { severity: "error", summary: "Frontmatter is not terminated." },
  FM003: { severity: "error", summary: "Malformed frontmatter entry." },
  NAME001: { severity: "error", summary: "Missing skill name." },
  NAME002: { severity: "error", summary: "Invalid skill name format." },
  NAME003: { severity: "warning", summary: "Directory name differs from the skill name." },
  NAME004: { severity: "error", summary: "Skill name exceeds 64 characters." },
  DESC001: { severity: "error", summary: "Missing description." },
  DESC002: { severity: "warning", summary: "Description is shorter than 20 characters." },
  DESC003: { severity: "error", summary: "Description exceeds 1024 characters." },
  BODY001: { severity: "error", summary: "SKILL.md body is empty." },
  BODY002: { severity: "warning", summary: "SKILL.md exceeds the byte budget." },
  BODY003: { severity: "warning", summary: "SKILL.md exceeds the word budget." },
  REF001: { severity: "warning", summary: "Referenced file does not exist." },
  REF002: { severity: "error", summary: "Reference escapes the skill directory." },
  META001: { severity: "warning", summary: "Unknown frontmatter key." },
  META002: { severity: "warning", summary: "Unsupported nested frontmatter." },
  DUPE001: { severity: "error", summary: "Duplicate skill name in the scanned set." },
};

const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LINK_PATTERN = /\]\(([^)\s]+)\)/g;
const BACKTICK_PATH = /`((?:references|assets|scripts)\/[^`\s]+)`/g;
const WORD_PATTERN = /\S+/g;
const EXTERNAL_URI_SCHEME = /^(https?:|mailto:|#|data:)/i;
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:[\\/]/;

/** @type {ReferenceFsOps} */
const DEFAULT_FS = { lstatSync, realpathSync };

/**
 * Validates that an optional numeric budget is a positive safe integer.
 * @param {unknown} value
 * @param {number} fallback
 * @param {string} optionName
 * @returns {number}
 */
export function resolvePositiveIntegerOption(value, fallback, optionName) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    const error = /** @type {RangeError & { code?: string }} */ (
      new RangeError(`option '${optionName}' must be a positive integer`)
    );
    error.code = "EUSAGE";
    throw error;
  }
  return value;
}

/**
 * Counts whitespace-delimited words without allocating a substring array.
 * @param {string} text
 * @returns {number}
 */
export function countWords(text) {
  let count = 0;
  for (const _ of text.matchAll(WORD_PATTERN)) {
    count += 1;
  }
  return count;
}

/**
 * Builds a structured diagnostic entry.
 * @param {string} ruleId
 * @param {string} message
 * @param {string} file
 * @param {number | undefined} [line]
 * @param {Record<string, unknown>} [extra]
 * @returns {Diagnostic}
 */
function diagnostic(ruleId, message, file, line, extra = {}) {
  return {
    ruleId,
    severity: RULES[ruleId].severity,
    message,
    file,
    line: line ?? 1,
    ...extra,
  };
}

/**
 * Checks whether an error carries a Node.js filesystem errno code.
 * @param {unknown} error
 * @returns {error is Error & { code?: string }}
 */
function isFsError(error) {
  return error instanceof Error;
}

/**
 * Decodes percent-encoded URI components (including `%2F` and `%5C`) safely.
 * @param {string} raw
 * @returns {string}
 */
function decodeReferenceTarget(raw) {
  try {
    return decodeURIComponent(raw);
  } catch (error) {
    if (error instanceof URIError) {
      return raw;
    }
    throw error;
  }
}

/**
 * Collects candidate relative file paths from Markdown links and backticked asset references.
 * @param {string} body
 * @returns {string[]}
 */
function collectReferenceCandidates(body) {
  /** @type {string[]} */
  const candidates = [];
  for (const match of body.matchAll(LINK_PATTERN)) {
    const target = match[1];
    if (EXTERNAL_URI_SCHEME.test(target)) continue;
    candidates.push(target.split("#")[0].split("?")[0]);
  }
  for (const match of body.matchAll(BACKTICK_PATH)) {
    candidates.push(match[1]);
  }
  return candidates;
}

/**
 * Verifies that a resolved path inside the skill directory exists and does not escape via symlink.
 * @param {string} target
 * @param {string} realRoot
 * @param {string} raw
 * @param {string} file
 * @param {ReferenceFsOps} fsOps
 * @returns {Diagnostic | null}
 */
function verifyTargetExistsAndContained(target, realRoot, raw, file, fsOps) {
  try {
    fsOps.lstatSync(target);
  } catch (error) {
    if (isFsError(error) && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return diagnostic("REF001", `referenced file '${raw}' does not exist`, file);
    }
    if (isFsError(error) && (error.code === "EACCES" || error.code === "EPERM")) {
      return diagnostic("REF001", `referenced file '${raw}' cannot be accessed`, file);
    }
    throw error;
  }

  try {
    const realTarget = fsOps.realpathSync(target);
    const rootPrefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep;
    if (realTarget !== realRoot && !realTarget.startsWith(rootPrefix)) {
      return diagnostic("REF002", `reference '${raw}' escapes the skill directory`, file);
    }
  } catch (error) {
    if (isFsError(error) && (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "ELOOP")) {
      return diagnostic("REF001", `referenced file '${raw}' does not exist`, file);
    }
    if (isFsError(error) && (error.code === "EACCES" || error.code === "EPERM")) {
      return diagnostic("REF001", `referenced file '${raw}' cannot be accessed`, file);
    }
    throw error;
  }
  return null;
}

/**
 * Validates Markdown links and backticked asset paths for traversal safety (`REF002`) and existence (`REF001`).
 * @param {SkillDocument} skill
 * @param {Diagnostic[]} diagnostics
 * @param {ReferenceFsOps} fsOps
 * @returns {void}
 */
function checkReferences(skill, diagnostics, fsOps) {
  const candidates = collectReferenceCandidates(skill.body);
  if (candidates.length === 0) return;

  /** @type {Set<string>} */
  const seen = new Set();
  const root = resolve(skill.dir);
  const rootPrefix = root.endsWith(sep) ? root : root + sep;
  let realRoot = root;
  try {
    realRoot = fsOps.realpathSync(root);
  } catch {
    realRoot = root;
  }

  for (const raw of candidates) {
    if (!raw || raw.startsWith("#")) continue;
    // Template placeholders such as references/{sub-skill-id}.md are patterns, not literal files.
    if (/[{}<>]/.test(raw)) continue;

    const decoded = decodeReferenceTarget(raw);
    if (decoded.includes("\0")) {
      diagnostics.push(diagnostic("REF002", `reference '${raw}' contains an invalid null byte`, skill.file));
      continue;
    }
    if (isAbsolute(decoded) || WINDOWS_DRIVE_PREFIX.test(decoded)) {
      diagnostics.push(diagnostic("REF002", `absolute reference '${raw}' cannot be bundled with the skill`, skill.file));
      continue;
    }

    const normalized = decoded.replaceAll("\\", "/");
    const target = resolve(skill.dir, normalized);
    if (target !== root && !target.startsWith(rootPrefix)) {
      diagnostics.push(diagnostic("REF002", `reference '${raw}' escapes the skill directory`, skill.file));
      continue;
    }
    if (seen.has(target)) continue;
    seen.add(target);

    const checkDiag = verifyTargetExistsAndContained(target, realRoot, raw, skill.file, fsOps);
    if (checkDiag) diagnostics.push(checkDiag);
  }
}

/**
 * Validates frontmatter presence, termination, and structural syntax (`FM001`–`FM003`, `META002`).
 * @param {ParsedFrontmatter} frontmatter
 * @param {string} file
 * @param {Diagnostic[]} diagnostics
 * @returns {Set<string>} Keys that already triggered `META002`.
 */
function checkFrontmatterStructure(frontmatter, file, diagnostics) {
  /** @type {Set<string>} */
  const reportedUnsupportedKeys = new Set();
  if (!frontmatter.present) {
    diagnostics.push(diagnostic("FM001", "SKILL.md must start with a YAML frontmatter block", file, 1));
    return reportedUnsupportedKeys;
  }
  if (!frontmatter.closed) {
    diagnostics.push(diagnostic("FM002", frontmatter.error.message, file, frontmatter.error.line));
    return reportedUnsupportedKeys;
  }
  for (const error of frontmatter.errors) {
    const unsupportedMatch = error.message.match(/^unsupported nested structure for '([^']+)'$/);
    if (unsupportedMatch) {
      const key = unsupportedMatch[1];
      if (key === "metadata") continue;
      reportedUnsupportedKeys.add(key);
      diagnostics.push(diagnostic("META002", error.message, file, error.line));
      continue;
    }
    const rule = error.message.includes("unsupported nested") ? "META002" : "FM003";
    diagnostics.push(diagnostic(rule, error.message, file, error.line));
  }
  return reportedUnsupportedKeys;
}

/**
 * Validates the `name` field (`NAME001`–`NAME004`) and returns the normalized non-empty skill name.
 * @param {Record<string, FrontmatterValue>} data
 * @param {Map<string, number> | undefined} keyLines
 * @param {string} dir
 * @param {string} file
 * @param {Diagnostic[]} diagnostics
 * @returns {string | null}
 */
function checkSkillName(data, keyLines, dir, file, diagnostics) {
  const nameLine = keyLines?.get("name");
  if (typeof data.name !== "string" || data.name.trim() === "") {
    diagnostics.push(diagnostic("NAME001", "frontmatter must define a non-empty 'name'", file, nameLine ?? 1));
    return null;
  }
  const name = data.name.trim();
  if (!NAME_PATTERN.test(name)) {
    diagnostics.push(diagnostic("NAME002", `name '${name}' must be lowercase letters, digits and single hyphens`, file, nameLine));
  }
  if (name.length > 64) {
    diagnostics.push(diagnostic("NAME004", `name is ${name.length} characters; the limit is 64`, file, nameLine));
  }
  const directory = dir.split(/[\\/]/).filter(Boolean).pop();
  if (directory && directory !== name) {
    diagnostics.push(diagnostic("NAME003", `directory '${directory}' does not match name '${name}'`, file, nameLine));
  }
  return name;
}

/**
 * Validates the `description` field (`DESC001`–`DESC003`).
 * @param {Record<string, FrontmatterValue>} data
 * @param {Map<string, number> | undefined} keyLines
 * @param {string} file
 * @param {Diagnostic[]} diagnostics
 * @returns {void}
 */
function checkSkillDescription(data, keyLines, file, diagnostics) {
  const descLine = keyLines?.get("description");
  if (typeof data.description !== "string" || data.description.trim() === "") {
    diagnostics.push(diagnostic("DESC001", "frontmatter must define a non-empty 'description'", file, descLine ?? 1));
    return;
  }
  const description = data.description.trim();
  if (description.length < 20) {
    diagnostics.push(diagnostic("DESC002", `description is ${description.length} characters; make it specific`, file, descLine));
  }
  if (description.length > 1024) {
    diagnostics.push(diagnostic("DESC003", `description is ${description.length} characters; the limit is 1024`, file, descLine));
  }
}

/**
 * Validates skill body non-emptiness and byte/word budgets (`BODY001`–`BODY003`).
 * @param {string} body
 * @param {number | undefined} endLine
 * @param {number} maxBytes
 * @param {number} maxWords
 * @param {string} file
 * @param {Diagnostic[]} diagnostics
 * @returns {void}
 */
function checkSkillBody(body, endLine, maxBytes, maxWords, file, diagnostics) {
  const line = endLine ?? 1;
  if (body.trim() === "") {
    diagnostics.push(diagnostic("BODY001", "the skill body is empty", file, line));
    return;
  }
  const byteLength = Buffer.byteLength(body, "utf8");
  if (byteLength > maxBytes) {
    diagnostics.push(diagnostic("BODY002", `body is ${byteLength} bytes; budget is ${maxBytes}`, file, line));
  }
  const words = countWords(body);
  if (words > maxWords) {
    diagnostics.push(diagnostic("BODY003", `body is ${words} words; budget is ${maxWords}`, file, line));
  }
}

/**
 * Checks known frontmatter keys (`META001`) and synthetic unsupported nested markers (`META002`).
 * @param {Record<string, FrontmatterValue>} data
 * @param {Map<string, number> | undefined} keyLines
 * @param {Set<string>} reportedUnsupportedKeys
 * @param {string} file
 * @param {Diagnostic[]} diagnostics
 * @returns {void}
 */
function checkFrontmatterKeys(data, keyLines, reportedUnsupportedKeys, file, diagnostics) {
  for (const key of Object.keys(data)) {
    if (!KNOWN_KEYS.has(key)) {
      diagnostics.push(diagnostic("META001", `unknown frontmatter key '${key}'`, file, keyLines?.get(key)));
    }
    const entry = data[key];
    if (
      entry &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      "__unsupported" in entry &&
      entry.__unsupported === true
    ) {
      // Metadata is an opaque extension bag; nested shapes there are legitimate.
      if (key !== "metadata" && !reportedUnsupportedKeys.has(key)) {
        diagnostics.push(diagnostic("META002", `'${key}' uses a nested structure the linter cannot verify`, file, keyLines?.get(key)));
      }
    }
  }
}

/**
 * Sorts diagnostics deterministically by 1-based line number then rule ID.
 * @param {Diagnostic[]} diagnostics
 * @returns {void}
 */
function sortDiagnostics(diagnostics) {
  diagnostics.sort((left, right) => left.line - right.line || left.ruleId.localeCompare(right.ruleId));
}

/**
 * Validates a single parsed `SKILL.md` document against all single-skill rules.
 * @param {SkillDocument} skill
 * @param {LintSkillOptions} [options]
 * @returns {SkillLintResult}
 */
export function lintSkill(skill, options = {}) {
  if (!skill || typeof skill !== "object") {
    throw new TypeError("skill must be an object");
  }
  const maxBytes = resolvePositiveIntegerOption(options.maxBytes, DEFAULT_MAX_BYTES, "maxBytes");
  const maxWords = resolvePositiveIntegerOption(options.maxWords, DEFAULT_MAX_WORDS, "maxWords");
  /** @type {ReferenceFsOps} */
  const fsOps = {
    lstatSync: options.fs?.lstatSync ?? DEFAULT_FS.lstatSync,
    realpathSync: options.fs?.realpathSync ?? DEFAULT_FS.realpathSync,
  };

  /** @type {Diagnostic[]} */
  const diagnostics = [];
  const frontmatter = skill.frontmatter;
  const reportedUnsupported = checkFrontmatterStructure(frontmatter, skill.file, diagnostics);

  /** @type {Record<string, FrontmatterValue>} */
  const data = frontmatter.data ?? {};
  const normalizedName = checkSkillName(data, frontmatter.keyLines, skill.dir, skill.file, diagnostics);
  checkSkillDescription(data, frontmatter.keyLines, skill.file, diagnostics);
  checkSkillBody(skill.body, frontmatter.endLine, maxBytes, maxWords, skill.file, diagnostics);
  checkFrontmatterKeys(data, frontmatter.keyLines, reportedUnsupported, skill.file, diagnostics);
  checkReferences(skill, diagnostics, fsOps);
  sortDiagnostics(diagnostics);

  const errors = diagnostics.filter((item) => item.severity === "error").length;
  const warnings = diagnostics.filter((item) => item.severity === "warning").length;
  return {
    file: skill.file,
    dir: skill.dir,
    name: normalizedName,
    diagnostics,
    errors,
    warnings,
    score: Math.max(0, 100 - errors * 15 - warnings * 4),
    ok: errors === 0,
  };
}

/**
 * Detects duplicate `name` values across a batch of linted skills and attaches `DUPE001` errors.
 * @param {SkillLintResult[]} results
 * @returns {SkillLintResult[]}
 */
export function addDuplicateDiagnostics(results) {
  /** @type {Map<string, SkillLintResult[]>} */
  const groups = new Map();
  for (const result of results) {
    if (!result.name || result.name.trim() === "") continue;
    let bucket = groups.get(result.name);
    if (!bucket) {
      bucket = [];
      groups.set(result.name, bucket);
    }
    bucket.push(result);
  }
  for (const [name, group] of groups) {
    if (group.length < 2) continue;
    for (const result of group) {
      const others = group.filter((item) => item !== result).map((item) => item.file);
      result.diagnostics.push({
        ruleId: "DUPE001",
        severity: "error",
        message: `skill name '${name}' is also used by ${others.join(", ")}`,
        file: result.file,
        line: 1,
      });
      sortDiagnostics(result.diagnostics);
      result.errors += 1;
      result.score = Math.max(0, result.score - 15);
      result.ok = false;
    }
  }
  return results;
}

/**
 * Computes a POSIX-slash-normalized path relative to `root`, falling back to `file` when identical.
 * @param {string} file
 * @param {string} root
 * @returns {string}
 */
export function relativeFile(file, root) {
  const rel = relative(root, file);
  return (rel || file).replaceAll("\\", "/");
}
