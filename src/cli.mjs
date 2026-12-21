#!/usr/bin/env node
// @ts-check
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lintPaths } from "./lint.mjs";
import { format } from "./report.mjs";
import { VERSION } from "./rules.mjs";

/**
 * @typedef {"text" | "json" | "sarif"} CliFormat
 *
 * @typedef {{
 *   paths: string[],
 *   format: CliFormat,
 *   strict: boolean,
 *   maxBytes: number | undefined,
 *   maxWords: number | undefined,
 *   exclude: string[],
 *   allowEmpty: boolean,
 *   color: boolean | undefined,
 *   quiet: boolean,
 *   sarif: string | undefined,
 *   help: boolean,
 *   version: boolean,
 * }} CliOptions
 *
 * @typedef {{
 *   stdout?: WritableLike | undefined,
 *   stderr?: WritableLike | undefined,
 *   cwd?: string | undefined,
 *   env?: ProcessEnv | undefined,
 * }} CliContext
 */

const VALID_FORMATS = new Set(["text", "json", "sarif"]);
const VALUE_FLAGS = new Set(["--format", "--sarif", "--max-bytes", "--max-words", "--exclude"]);
const POSITIVE_DECIMAL = /^[1-9]\d*$/;

const HELP = `skilllint ${VERSION}

Usage
  skilllint [paths...] [options]

Paths may be skill directories, SKILL.md files, or a tree that contains them.
Default path: .

Options
  --format <text|json|sarif>  Output format (default: text)
  --sarif <file>              Also write a SARIF 2.1.0 report
  --strict                    Treat warnings as errors
  --max-bytes <n>             Body byte budget per skill (default: 100000)
  --max-words <n>             Body word budget per skill (default: 5000)
  --exclude <substring>       Skip paths containing this substring (repeatable)
  --allow-empty               Exit 0 when no SKILL.md is found
  --no-color                  Disable ANSI colour
  --quiet                     Print nothing on success
  --version                   Print the version
  --help                      Show this help

Exit codes
  0  no errors (warnings allowed unless --strict)
  1  lint errors, or warnings under --strict
  2  usage or filesystem error
`;

/**
 * Throws a coded `EUSAGE` CLI error.
 * @param {string} message
 * @returns {never}
 */
function usage(message) {
  const error = /** @type {Error & { code: string }} */ (new Error(message));
  error.code = "EUSAGE";
  throw error;
}

/**
 * Extracts an Error message safely from an unknown caught value.
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Validates and narrows the `--format` value.
 * @param {string} value
 * @returns {CliFormat}
 */
function parseFormatValue(value) {
  if (!VALID_FORMATS.has(value)) {
    usage(`unknown format: ${value}`);
  }
  return /** @type {CliFormat} */ (value);
}

/**
 * Parses a strictly positive base-10 integer CLI flag value.
 * @param {string} flag
 * @param {string} value
 * @returns {number}
 */
function parsePositiveIntegerFlag(flag, value) {
  if (!POSITIVE_DECIMAL.test(value)) {
    usage(`${flag} needs a positive integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    usage(`${flag} needs a positive integer`);
  }
  return parsed;
}

/**
 * Applies a value-bearing CLI flag to `options`.
 * @param {CliOptions} options
 * @param {string} flag
 * @param {string | undefined} value
 * @returns {void}
 */
function applyValueFlag(options, flag, value) {
  if (value === undefined) {
    usage(`${flag} needs a value`);
  }
  if (flag === "--format") {
    options.format = parseFormatValue(value);
  } else if (flag === "--sarif") {
    if (value === "") usage("--sarif needs a value");
    options.sarif = value;
  } else if (flag === "--max-bytes") {
    options.maxBytes = parsePositiveIntegerFlag("--max-bytes", value);
  } else if (flag === "--max-words") {
    options.maxWords = parsePositiveIntegerFlag("--max-words", value);
  } else if (flag === "--exclude") {
    if (value === "") usage("--exclude needs a value");
    options.exclude.push(value);
  }
}

/**
 * Applies boolean flags and returns `true` when matched.
 * @param {CliOptions} options
 * @param {string} argument
 * @returns {boolean}
 */
function applyBooleanFlag(options, argument) {
  if (argument === "--help" || argument === "-h") { options.help = true; return true; }
  if (argument === "--version" || argument === "-v") { options.version = true; return true; }
  if (argument === "--strict") { options.strict = true; return true; }
  if (argument === "--allow-empty") { options.allowEmpty = true; return true; }
  if (argument === "--quiet") { options.quiet = true; return true; }
  if (argument === "--no-color") { options.color = false; return true; }
  if (argument === "--color") { options.color = true; return true; }
  return false;
}

/**
 * Parses CLI `argv` tokens into validated `CliOptions`.
 * @param {string[]} argv
 * @returns {CliOptions}
 */
export function parseArgs(argv) {
  if (!Array.isArray(argv)) {
    usage("argv must be an array of strings");
  }
  /** @type {CliOptions} */
  const options = {
    paths: [], format: "text", strict: false, maxBytes: undefined, maxWords: undefined,
    exclude: [], allowEmpty: false, color: undefined, quiet: false, sarif: undefined,
    help: false, version: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (applyBooleanFlag(options, argument)) continue;
    if (VALUE_FLAGS.has(argument)) {
      applyValueFlag(options, argument, argv[index + 1]);
      index += 1;
      continue;
    }
    const eqIndex = argument.indexOf("=");
    if (argument.startsWith("--") && eqIndex !== -1) {
      const flag = argument.slice(0, eqIndex);
      if (VALUE_FLAGS.has(flag)) {
        applyValueFlag(options, flag, argument.slice(eqIndex + 1));
        continue;
      }
    }
    if (argument.startsWith("-")) {
      usage(`unknown option: ${argument}`);
    }
    options.paths.push(argument);
  }

  if (options.paths.length === 0) options.paths.push(".");
  return options;
}

/**
 * Executes the CLI workflow and returns an exit status code (`0`, `1`, or `2`).
 * @param {string[]} [argv]
 * @param {CliContext} [context]
 * @returns {number}
 */
export function run(argv = process.argv.slice(2), context = {}) {
  const stdout = context.stdout ?? process.stdout;
  const stderr = context.stderr ?? process.stderr;
  const env = context.env ?? process.env;

  /** @type {CliOptions} */
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr.write(`skilllint: ${errorMessage(error)}\n\n${HELP}`);
    return 2;
  }

  if (options.help) { stdout.write(HELP); return 0; }
  if (options.version) { stdout.write(`${VERSION}\n`); return 0; }

  let report;
  try {
    report = lintPaths(options.paths, {
      strict: options.strict,
      maxBytes: options.maxBytes,
      maxWords: options.maxWords,
      exclude: options.exclude,
      allowEmpty: options.allowEmpty,
      version: VERSION,
      cwd: context.cwd ?? process.cwd(),
    });
  } catch (error) {
    stderr.write(`skilllint: ${errorMessage(error)}\n`);
    return 2;
  }

  if (options.sarif) {
    try {
      writeFileSync(resolve(options.sarif), `${format(report, "sarif")}\n`, "utf8");
    } catch (error) {
      stderr.write(`skilllint: cannot write SARIF: ${errorMessage(error)}\n`);
      return 2;
    }
  }

  const color = options.color ?? Boolean(stdout.isTTY && !env.NO_COLOR);
  const output = format(report, options.format, { color });
  const successful = report.errors === 0 && !(options.strict && report.warnings > 0);
  if (!(options.quiet && successful)) {
    stdout.write(`${output}\n`);
  }
  if (report.scanned === 0) return 0;
  const failed = report.errors > 0 || (options.strict && report.warnings > 0);
  return failed ? 1 : 0;
}

/**
 * Checks whether the CLI module was invoked directly as the main Node script.
 * @param {string} metaUrl
 * @param {string | undefined} argvEntry
 * @returns {boolean}
 */
export function isDirectExecution(metaUrl, argvEntry) {
  if (!argvEntry) return false;
  try {
    return pathToFileURL(resolve(argvEntry)).href === metaUrl || argvEntry.endsWith("cli.mjs");
  } catch {
    return false;
  }
}

if (isDirectExecution(import.meta.url, process.argv[1])) {
  process.exitCode = run();
}
