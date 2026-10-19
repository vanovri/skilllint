import { existsSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const VERSION = "0.1.0";

export const KNOWN_KEYS = new Set([
  "name", "description", "license", "allowed-tools", "metadata",
  "version", "author", "model", "compatibility", "argument-hint",
  "disable-model-invocation", "agents", "departments", "user-invocable",
  "context", "hooks", "tools",
]);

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

function checkReferences(skill, diagnostics) {
  const body = skill.body;
  const seen = new Set();
  const candidates = [];
  for (const match of body.matchAll(LINK_PATTERN)) {
    const target = match[1];
    if (/^(https?:|mailto:|#|data:)/i.test(target)) continue;
    candidates.push(target.split("#")[0].split("?")[0]);
  }
  for (const match of body.matchAll(BACKTICK_PATH)) candidates.push(match[1]);
  for (const raw of candidates) {
    if (!raw || raw.startsWith("#")) continue;
    // Template placeholders such as references/{sub-skill-id}.md are not files.
    if (/[{}<>]/.test(raw)) continue;
    let decoded = raw;
    try { decoded = decodeURI(raw); } catch { /* keep raw */ }
    if (isAbsolute(decoded)) {
      diagnostics.push(diagnostic("REF002", `absolute reference '${raw}' cannot be bundled with the skill`, skill.file));
      continue;
    }
    const target = resolve(skill.dir, decoded);
    const root = resolve(skill.dir);
    if (target !== root && !target.startsWith(root + sep)) {
      diagnostics.push(diagnostic("REF002", `reference '${raw}' escapes the skill directory`, skill.file));
      continue;
    }
    if (seen.has(target)) continue;
    seen.add(target);
    if (!existsSync(target)) {
      diagnostics.push(diagnostic("REF001", `referenced file '${raw}' does not exist`, skill.file));
    } else if (statSync(target).isDirectory() && !decoded.endsWith("/")) {
      // A directory link is unusual but not a broken reference; leave it alone.
    }
  }
}

export function lintSkill(skill, options = {}) {
  const maxBytes = options.maxBytes ?? 100_000;
  const maxWords = options.maxWords ?? 5000;
  const diagnostics = [];
  const frontmatter = skill.frontmatter;

  if (!frontmatter.present) {
    diagnostics.push(diagnostic("FM001", "SKILL.md must start with a YAML frontmatter block", skill.file, 1));
  } else if (!frontmatter.closed) {
    diagnostics.push(diagnostic("FM002", frontmatter.error.message, skill.file, frontmatter.error.line));
  } else {
    for (const error of frontmatter.errors) {
      if (/unsupported nested structure for 'metadata'/.test(error.message)) continue;
      const rule = error.message.includes("unsupported nested") ? "META002" : "FM003";
      diagnostics.push(diagnostic(rule, error.message, skill.file, error.line));
    }
  }

  const data = frontmatter.data ?? {};
  const nameLine = frontmatter.keyLines?.get("name");
  const descLine = frontmatter.keyLines?.get("description");

  if (typeof data.name !== "string" || data.name.trim() === "") {
    diagnostics.push(diagnostic("NAME001", "frontmatter must define a non-empty 'name'", skill.file, nameLine ?? 1));
  } else {
    const name = data.name.trim();
    if (!NAME_PATTERN.test(name)) {
      diagnostics.push(diagnostic("NAME002", `name '${name}' must be lowercase letters, digits and single hyphens`, skill.file, nameLine));
    }
    if (name.length > 64) {
      diagnostics.push(diagnostic("NAME004", `name is ${name.length} characters; the limit is 64`, skill.file, nameLine));
    }
    const directory = skill.dir.split(/[\\/]/).pop();
    if (directory && directory !== name) {
      diagnostics.push(diagnostic("NAME003", `directory '${directory}' does not match name '${name}'`, skill.file, nameLine));
    }
  }

  if (typeof data.description !== "string" || data.description.trim() === "") {
    diagnostics.push(diagnostic("DESC001", "frontmatter must define a non-empty 'description'", skill.file, descLine ?? 1));
  } else {
    const description = data.description.trim();
    if (description.length < 20) {
      diagnostics.push(diagnostic("DESC002", `description is ${description.length} characters; make it specific`, skill.file, descLine));
    }
    if (description.length > 1024) {
      diagnostics.push(diagnostic("DESC003", `description is ${description.length} characters; the limit is 1024`, skill.file, descLine));
    }
  }

  if (skill.body.trim() === "") {
    diagnostics.push(diagnostic("BODY001", "the skill body is empty", skill.file, frontmatter.endLine ?? 1));
  } else {
    if (Buffer.byteLength(skill.body, "utf8") > maxBytes) {
      diagnostics.push(diagnostic("BODY002", `body is ${Buffer.byteLength(skill.body, "utf8")} bytes; budget is ${maxBytes}`, skill.file, frontmatter.endLine ?? 1));
    }
    const words = skill.body.trim().split(/\s+/).length;
    if (words > maxWords) {
      diagnostics.push(diagnostic("BODY003", `body is ${words} words; budget is ${maxWords}`, skill.file, frontmatter.endLine ?? 1));
    }
  }

  for (const key of Object.keys(data)) {
    if (!KNOWN_KEYS.has(key)) {
      diagnostics.push(diagnostic("META001", `unknown frontmatter key '${key}'`, skill.file, frontmatter.keyLines?.get(key)));
    }
    if (data[key] && typeof data[key] === "object" && data[key].__unsupported) {
      // Metadata is an opaque extension bag; nested shapes there are legitimate.
      if (key !== "metadata") {
        diagnostics.push(diagnostic("META002", `'${key}' uses a nested structure the linter cannot verify`, skill.file, frontmatter.keyLines?.get(key)));
      }
    }
  }

  checkReferences(skill, diagnostics);
  diagnostics.sort((left, right) => left.line - right.line || left.ruleId.localeCompare(right.ruleId));

  const errors = diagnostics.filter((item) => item.severity === "error").length;
  const warnings = diagnostics.filter((item) => item.severity === "warning").length;
  return {
    file: skill.file,
    dir: skill.dir,
    name: typeof data.name === "string" ? data.name : null,
    diagnostics,
    errors,
    warnings,
    score: Math.max(0, 100 - errors * 15 - warnings * 4),
    ok: errors === 0,
  };
}

export function addDuplicateDiagnostics(results) {
  const groups = new Map();
  for (const result of results) {
    if (!result.name) continue;
    if (!groups.has(result.name)) groups.set(result.name, []);
    groups.get(result.name).push(result);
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
      result.errors += 1;
      result.score = Math.max(0, result.score - 15);
      result.ok = false;
    }
  }
  return results;
}

export function relativeFile(file, root) {
  const rel = relative(root, file);
  return (rel || file).replaceAll("\\", "/");
}
