#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { lintPaths } from "./lint.mjs";
import { format } from "./report.mjs";
import { VERSION } from "./rules.mjs";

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

function usage(message) {
  const error = new Error(message);
  error.code = "EUSAGE";
  throw error;
}

export function parseArgs(argv) {
  const options = {
    paths: [], format: "text", strict: false, maxBytes: undefined, maxWords: undefined,
    exclude: [], allowEmpty: false, color: undefined, quiet: false, sarif: undefined,
    help: false, version: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") { options.help = true; continue; }
    if (argument === "--version" || argument === "-v") { options.version = true; continue; }
    if (argument === "--strict") { options.strict = true; continue; }
    if (argument === "--allow-empty") { options.allowEmpty = true; continue; }
    if (argument === "--quiet") { options.quiet = true; continue; }
    if (argument === "--no-color") { options.color = false; continue; }
    if (argument === "--color") { options.color = true; continue; }
    if (argument === "--format" || argument === "--sarif" || argument === "--max-bytes" || argument === "--max-words" || argument === "--exclude") {
      const value = argv[index + 1];
      if (value === undefined) usage(`${argument} needs a value`);
      index += 1;
      if (argument === "--format") {
        if (!["text", "json", "sarif"].includes(value)) usage(`unknown format: ${value}`);
        options.format = value;
      } else if (argument === "--sarif") {
        options.sarif = value;
      } else if (argument === "--max-bytes") {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed <= 0) usage("--max-bytes needs a positive integer");
        options.maxBytes = parsed;
      } else if (argument === "--max-words") {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed <= 0) usage("--max-words needs a positive integer");
        options.maxWords = parsed;
      } else {
        options.exclude.push(value);
      }
      continue;
    }
    if (argument.startsWith("--format=")) {
      const value = argument.slice("--format=".length);
      if (!["text", "json", "sarif"].includes(value)) usage(`unknown format: ${value}`);
      options.format = value;
      continue;
    }
    if (argument.startsWith("-")) usage(`unknown option: ${argument}`);
    options.paths.push(argument);
  }
  if (options.paths.length === 0) options.paths.push(".");
  return options;
}

export function run(argv = process.argv.slice(2), context = {}) {
  const stdout = context.stdout ?? process.stdout;
  const stderr = context.stderr ?? process.stderr;
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr.write(`skilllint: ${error.message}\n\n${HELP}`);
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
    stderr.write(`skilllint: ${error.message}\n`);
    return 2;
  }

  if (options.sarif) {
    try {
      writeFileSync(resolve(options.sarif), format(report, "sarif") + "\n", "utf8");
    } catch (error) {
      stderr.write(`skilllint: cannot write SARIF: ${error.message}\n`);
      return 2;
    }
  }

  const color = options.color ?? (stdout.isTTY && !process.env.NO_COLOR);
  const output = format(report, options.format, { color });
  if (!(options.quiet && report.errors === 0)) stdout.write(output + "\n");
  if (report.scanned === 0) return options.allowEmpty ? 0 : 2;
  const failed = report.errors > 0 || (options.strict && report.warnings > 0);
  return failed ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll("\\", "/")}` || process.argv[1]?.endsWith("cli.mjs")) {
  process.exitCode = run();
}
