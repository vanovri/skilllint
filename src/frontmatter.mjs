// Minimal, dependency-free parser for the YAML subset used by SKILL.md.
// It is intentionally strict: unsupported structures become diagnostics instead
// of being silently reinterpreted.

const BLOCK_PATTERN = /^([A-Za-z0-9_.-]+):\s*(.*)$/;
const LIST_ITEM = /^\s*-\s*(.*)$/;

function unquote(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    const quote = trimmed[0];
    const inner = trimmed.slice(1, -1);
    if (quote === '"') return inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\").replace(/\\n/g, "\n");
    return inner.replace(/''/g, "'");
  }
  return trimmed.replace(/\s+#.*$/, "").trim();
}

function collectIndented(lines, start, end) {
  const collected = [];
  let index = start;
  while (index < end) {
    const raw = lines[index];
    if (raw.trim() === "" || /^\s/.test(raw)) {
      collected.push(raw);
      index += 1;
      continue;
    }
    break;
  }
  while (collected.length && collected[collected.length - 1].trim() === "") collected.pop();
  return { collected, next: index };
}

function parseBlockScalar(header, lines) {
  const folded = header.startsWith(">");
  const keep = !header.endsWith("-") && !header.endsWith("+");
  const indents = lines.filter((line) => line.trim() !== "").map((line) => line.match(/^\s*/)[0].length);
  const indent = indents.length ? Math.min(...indents) : 0;
  const content = lines.map((line) => line.slice(Math.min(indent, line.length)));
  let text = folded ? content.join(" ") : content.join("\n");
  text = text.replace(/[ \t]+$/gm, "");
  return keep ? text.replace(/\n+$/, "") : text.replace(/\n+$/, "");
}

function parseNested(lines) {
  const meaningful = lines.filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  if (!meaningful.length) return { kind: "empty" };
  if (meaningful.every((line) => LIST_ITEM.test(line))) {
    return { kind: "list", value: meaningful.map((line) => unquote(line.match(LIST_ITEM)[1])) };
  }
  if (meaningful.every((line) => BLOCK_PATTERN.test(line.trim()))) {
    const value = {};
    for (const line of meaningful) {
      const match = line.trim().match(BLOCK_PATTERN);
      value[match[1]] = unquote(match[2]);
    }
    return { kind: "map", value };
  }
  return { kind: "unsupported" };
}

export function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length === 0 || lines[0].trim() !== "---") {
    return { present: false };
  }
  let closing = -1;
  for (let index = 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed === "---" || trimmed === "...") {
      closing = index;
      break;
    }
  }
  if (closing === -1) {
    return { present: true, closed: false, error: { line: 1, message: "frontmatter is not terminated by ---" } };
  }
  const data = {};
  const keyLines = new Map();
  const errors = [];
  let index = 1;
  while (index < closing) {
    const raw = lines[index];
    if (raw.trim() === "" || raw.trim().startsWith("#")) {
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
    if (Object.hasOwn(data, key)) {
      errors.push({ line: index + 1, message: `duplicate key '${key}'` });
    }
    keyLines.set(key, index + 1);
    if (rest === "") {
      const { collected, next } = collectIndented(lines, index + 1, closing);
      const nested = parseNested(collected);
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
    if (/^[|>][+-]?$/.test(rest.trim())) {
      const { collected, next } = collectIndented(lines, index + 1, closing);
      data[key] = parseBlockScalar(rest.trim(), collected);
      index = next;
      continue;
    }
    data[key] = unquote(rest);
    index += 1;
  }
  return {
    present: true,
    closed: true,
    data,
    keyLines,
    errors,
    startLine: 1,
    endLine: closing + 1,
    bodyStart: closing + 1,
  };
}
