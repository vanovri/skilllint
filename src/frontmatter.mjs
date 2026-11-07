// @ts-check
// Minimal, dependency-free parser for the YAML subset used by SKILL.md.
// It is intentionally strict: unsupported structures become diagnostics instead
// of being silently reinterpreted.

/**
 * @typedef {{ line: number, message: string }} FrontmatterSyntaxError
 * @typedef {{ __unsupported: true }} UnsupportedFrontmatterValue
 * @typedef {string | string[] | Record<string, string> | UnsupportedFrontmatterValue} FrontmatterValue
 * @typedef {{ text: string, line: number }} NumberedLine
 * @typedef {"strip" | "clip" | "keep"} ChompMode
 *
 * @typedef {(
 *   | {
 *       present: false,
 *       closed?: undefined,
 *       error?: undefined,
 *       data?: undefined,
 *       keyLines?: undefined,
 *       errors?: undefined,
 *       startLine?: undefined,
 *       endLine?: undefined,
 *       bodyStart?: undefined,
 *       body?: undefined,
 *     }
 *   | {
 *       present: true,
 *       closed: false,
 *       error: FrontmatterSyntaxError,
 *       data?: undefined,
 *       keyLines?: undefined,
 *       errors?: undefined,
 *       startLine?: undefined,
 *       endLine?: undefined,
 *       bodyStart?: undefined,
 *       body?: undefined,
 *     }
 *   | {
 *       present: true,
 *       closed: true,
 *       error?: undefined,
 *       data: Record<string, FrontmatterValue>,
 *       keyLines: Map<string, number>,
 *       errors: FrontmatterSyntaxError[],
 *       startLine: number,
 *       endLine: number,
 *       bodyStart: number,
 *       body: string,
 *     }
 * )} ParsedFrontmatter
 */

const BLOCK_PATTERN = /^([A-Za-z0-9_.-]+):\s*(.*)$/;
const LIST_ITEM = /^\s*-\s*(.*)$/;
const BLOCK_SCALAR_HEADER = /^([|>][+-]?)(?:\s+#.*)?$/;
const TRAILING_COMMENT_OR_EMPTY = /^\s*(?:#.*)?$/;

/**
 * Unescapes a double-quoted YAML scalar in a single pass and validates closure.
 * @param {string} trimmed
 * @param {number} line
 * @param {FrontmatterSyntaxError[]} errors
 * @returns {string}
 */
function parseDoubleQuoted(trimmed, line, errors) {
  let out = "";
  let index = 1;
  while (index < trimmed.length) {
    const ch = trimmed[index];
    if (ch === "\\") {
      if (index + 1 >= trimmed.length) break;
      const next = trimmed[index + 1];
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else if (next === '"' || next === "\\") out += next;
      else out += `\\${next}`;
      index += 2;
      continue;
    }
    if (ch === '"') {
      const rest = trimmed.slice(index + 1);
      if (!TRAILING_COMMENT_OR_EMPTY.test(rest)) {
        errors.push({ line, message: "unexpected trailing characters after quoted string" });
      }
      return out;
    }
    out += ch;
    index += 1;
  }
  errors.push({ line, message: "unterminated double-quoted string" });
  return trimmed.slice(1);
}

/**
 * Unescapes a single-quoted YAML scalar (`''` -> `'`) and validates closure.
 * @param {string} trimmed
 * @param {number} line
 * @param {FrontmatterSyntaxError[]} errors
 * @returns {string}
 */
function parseSingleQuoted(trimmed, line, errors) {
  let out = "";
  let index = 1;
  while (index < trimmed.length) {
    const ch = trimmed[index];
    if (ch === "'") {
      if (trimmed[index + 1] === "'") {
        out += "'";
        index += 2;
        continue;
      }
      const rest = trimmed.slice(index + 1);
      if (!TRAILING_COMMENT_OR_EMPTY.test(rest)) {
        errors.push({ line, message: "unexpected trailing characters after quoted string" });
      }
      return out;
    }
    out += ch;
    index += 1;
  }
  errors.push({ line, message: "unterminated single-quoted string" });
  return trimmed.slice(1);
}

/**
 * Parses an inline scalar value (double-quoted, single-quoted, or unquoted with `#` comment stripping).
 * @param {string} rawValue
 * @param {number} line
 * @param {FrontmatterSyntaxError[]} errors
 * @returns {string}
 */
function parseScalar(rawValue, line, errors) {
  const trimmed = rawValue.trim();
  if (trimmed === "" || trimmed.startsWith("#")) return "";
  if (trimmed.startsWith('"')) return parseDoubleQuoted(trimmed, line, errors);
  if (trimmed.startsWith("'")) return parseSingleQuoted(trimmed, line, errors);
  return trimmed.replace(/\s+#.*$/, "").trim();
}

/**
 * Collects indented and blank lines belonging to a block scalar or nested structure,
 * tracking trailing blank lines separately for YAML chomping semantics.
 * @param {string[]} lines
 * @param {number} start
 * @param {number} end
 * @returns {{ collected: NumberedLine[], trailingBlanks: number, next: number }}
 */
function collectIndented(lines, start, end) {
  /** @type {NumberedLine[]} */
  const collected = [];
  let index = start;
  while (index < end) {
    const raw = lines[index];
    if (raw.trim() === "" || /^\s/.test(raw)) {
      collected.push({ text: raw, line: index + 1 });
      index += 1;
      continue;
    }
    break;
  }
  let trailingBlanks = 0;
  while (collected.length > 0 && collected[collected.length - 1].text.trim() === "") {
    collected.pop();
    trailingBlanks += 1;
  }
  return { collected, trailingBlanks, next: index };
}

/**
 * Folds lines per YAML folded block scalar semantics:
 * adjacent non-empty lines join with single spaces; N blank lines become N newlines.
 * @param {string[]} contentLines
 * @returns {string}
 */
function foldLines(contentLines) {
  let result = "";
  let blankRun = 0;
  let hasContent = false;
  for (const line of contentLines) {
    if (line === "") {
      blankRun += 1;
      continue;
    }
    if (blankRun > 0) {
      result += "\n".repeat(blankRun);
      blankRun = 0;
    } else if (hasContent) {
      result += " ";
    }
    result += line;
    hasContent = true;
  }
  if (blankRun > 0) {
    result += "\n".repeat(blankRun);
  }
  return result;
}

/**
 * Parses a YAML literal (`|`) or folded (`>`) block scalar with chomping indicators (`-`, `+`, default).
 * @param {string} header
 * @param {NumberedLine[]} collected
 * @param {number} trailingBlanks
 * @returns {string}
 */
function parseBlockScalar(header, collected, trailingBlanks) {
  const folded = header.startsWith(">");
  /** @type {ChompMode} */
  const chomp = header.endsWith("+") ? "keep" : header.endsWith("-") ? "strip" : "clip";
  if (collected.length === 0) {
    return chomp === "keep" ? "\n".repeat(trailingBlanks) : "";
  }
  const indents = collected
    .filter((entry) => entry.text.trim() !== "")
    .map((entry) => {
      const match = entry.text.match(/^\s*/);
      return match ? match[0].length : 0;
    });
  const indent = indents.length > 0 ? Math.min(...indents) : 0;
  const content = collected.map((entry) =>
    entry.text.slice(Math.min(indent, entry.text.length)).replace(/[ \t]+$/, ""),
  );
  const joined = folded ? foldLines(content) : content.join("\n");
  const stripped = joined.replace(/\n+$/, "");
  if (chomp === "keep") {
    return `${stripped}${"\n".repeat(1 + trailingBlanks)}`;
  }
  return stripped;
}

/**
 * Parses a 1-level nested list (`- item`) or 1-level map (`key: value`).
 * @param {NumberedLine[]} collected
 * @param {FrontmatterSyntaxError[]} errors
 * @returns {{ kind: "empty" } | { kind: "list", value: string[] } | { kind: "map", value: Record<string, string> } | { kind: "unsupported" }}
 */
function parseNested(collected, errors) {
  const meaningful = collected.filter((entry) => {
    const trimmed = entry.text.trim();
    return trimmed !== "" && !trimmed.startsWith("#");
  });
  if (meaningful.length === 0) return { kind: "empty" };
  if (meaningful.every((entry) => LIST_ITEM.test(entry.text))) {
    const value = meaningful.map((entry) => {
      const match = entry.text.match(LIST_ITEM);
      return parseScalar(match ? match[1] : "", entry.line, errors);
    });
    return { kind: "list", value };
  }
  if (meaningful.every((entry) => BLOCK_PATTERN.test(entry.text.trim()))) {
    /** @type {Record<string, string>} */
    const value = {};
    for (const entry of meaningful) {
      const match = entry.text.trim().match(BLOCK_PATTERN);
      if (match) {
        value[match[1]] = parseScalar(match[2], entry.line, errors);
      }
    }
    return { kind: "map", value };
  }
  return { kind: "unsupported" };
}

/**
 * Scans for the opening `---` fence and closing `---`/`...` fence without splitting the Markdown body.
 * @param {string} text
 * @returns {{ kind: "absent" } | { kind: "unclosed" } | { kind: "closed", lines: string[], closing: number, body: string }}
 */
function findFrontmatterBounds(text) {
  if (text.length === 0) return { kind: "absent" };
  const firstBreak = text.indexOf("\n");
  const firstRaw = firstBreak === -1 ? text : text.slice(0, firstBreak);
  const firstLine = firstRaw.endsWith("\r") ? firstRaw.slice(0, -1) : firstRaw;
  if (firstLine.trim() !== "---") {
    return { kind: "absent" };
  }
  if (firstBreak === -1) {
    return { kind: "unclosed" };
  }

  /** @type {string[]} */
  const lines = [firstLine];
  let cursor = firstBreak + 1;
  while (cursor <= text.length) {
    const nextBreak = text.indexOf("\n", cursor);
    const segment = nextBreak === -1 ? text.slice(cursor) : text.slice(cursor, nextBreak);
    const line = segment.endsWith("\r") ? segment.slice(0, -1) : segment;
    const trimmed = line.trim();
    if (trimmed === "---" || trimmed === "...") {
      const closing = lines.length;
      lines.push(line);
      const rawBody = nextBreak === -1 ? "" : text.slice(nextBreak + 1);
      const body = rawBody.includes("\r") ? rawBody.replaceAll("\r\n", "\n") : rawBody;
      return { kind: "closed", lines, closing, body };
    }
    lines.push(line);
    if (nextBreak === -1) break;
    cursor = nextBreak + 1;
  }
  return { kind: "unclosed" };
}

/**
 * Parses top-level frontmatter lines between opening and closing fences.
 * @param {string[]} lines
 * @param {number} closing
 * @returns {{ data: Record<string, FrontmatterValue>, keyLines: Map<string, number>, errors: FrontmatterSyntaxError[] }}
 */
function parseFrontmatterEntries(lines, closing) {
  /** @type {Record<string, FrontmatterValue>} */
  const data = {};
  /** @type {Map<string, number>} */
  const keyLines = new Map();
  /** @type {FrontmatterSyntaxError[]} */
  const errors = [];
  let index = 1;

  while (index < closing) {
    const raw = lines[index];
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      index += 1;
      continue;
    }
    if (/^\s/.test(raw)) {
      errors.push({ line: index + 1, message: "unexpected indentation at top level" });
      index += 1;
      continue;
    }
    const match = raw.match(BLOCK_PATTERN);
    if (!match) {
      errors.push({ line: index + 1, message: "expected 'key: value'" });
      index += 1;
      continue;
    }
    const key = match[1];
    const rest = match[2];
    const restTrimmed = rest.trim();
    if (Object.hasOwn(data, key)) {
      errors.push({ line: index + 1, message: `duplicate key '${key}'` });
    }
    keyLines.set(key, index + 1);

    if (restTrimmed === "" || restTrimmed.startsWith("#")) {
      const { collected, next } = collectIndented(lines, index + 1, closing);
      const nested = parseNested(collected, errors);
      if (nested.kind === "unsupported") {
        errors.push({ line: index + 1, message: `unsupported nested structure for '${key}'` });
        data[key] = { __unsupported: true };
      } else if (nested.kind === "empty") {
        data[key] = "";
      } else {
        data[key] = nested.value;
      }
      index = next;
      continue;
    }

    const headerMatch = restTrimmed.match(BLOCK_SCALAR_HEADER);
    if (headerMatch) {
      const { collected, trailingBlanks, next } = collectIndented(lines, index + 1, closing);
      data[key] = parseBlockScalar(headerMatch[1], collected, trailingBlanks);
      index = next;
      continue;
    }

    data[key] = parseScalar(rest, index + 1, errors);
    index += 1;
  }

  return { data, keyLines, errors };
}

/**
 * Parses YAML frontmatter and extracts the normalized Markdown body from a `SKILL.md` document.
 * @param {string} text
 * @returns {ParsedFrontmatter}
 */
export function parseFrontmatter(text) {
  if (typeof text !== "string") {
    throw new TypeError("frontmatter input must be a string");
  }
  const bounds = findFrontmatterBounds(text);
  if (bounds.kind === "absent") {
    return { present: false };
  }
  if (bounds.kind === "unclosed") {
    return {
      present: true,
      closed: false,
      error: { line: 1, message: "frontmatter is not terminated by ---" },
    };
  }
  const { data, keyLines, errors } = parseFrontmatterEntries(bounds.lines, bounds.closing);
  return {
    present: true,
    closed: true,
    data,
    keyLines,
    errors,
    startLine: 1,
    endLine: bounds.closing + 1,
    bodyStart: bounds.closing + 1,
    body: bounds.body,
  };
}
