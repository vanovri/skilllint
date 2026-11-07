import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontmatter } from "../src/frontmatter.mjs";

describe("parseFrontmatter — scalars, quotes, escapes, and comments", () => {
  test("parses double-quoted escapes accurately without double-unescaping", () => {
    const doc = [
      "---",
      'escaped_quote: "say \\"hello\\""',
      'escaped_slash_n: "literal \\\\n not newline"',
      'real_newline_tab_cr: "line1\\nline2\\tcol\\rend"',
      "---",
      "Body text",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.present, true);
    assert.equal(parsed.closed, true);
    assert.equal(parsed.data.escaped_quote, 'say "hello"');
    assert.equal(parsed.data.escaped_slash_n, "literal \\n not newline");
    assert.equal(parsed.data.real_newline_tab_cr, "line1\nline2\tcol\rend");
    assert.equal(parsed.body, "Body text");
  });

  test("parses single-quoted strings with escaped single quotes and trailing comments", () => {
    const doc = [
      "---",
      "single: 'it''s # inside quotes' # trailing comment outside quotes",
      'double: "hash # inside double" # trailing comment',
      "unquoted: plain value # stripped comment",
      "empty_with_comment: # nothing here",
      "...",
      "# Body after ellipsis fence",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.closed, true);
    assert.equal(parsed.endLine, 6);
    assert.equal(parsed.data.single, "it's # inside quotes");
    assert.equal(parsed.data.double, "hash # inside double");
    assert.equal(parsed.data.unquoted, "plain value");
    assert.equal(parsed.data.empty_with_comment, "");
    assert.equal(parsed.body, "# Body after ellipsis fence");
  });

  test("reports unclosed quotes, single quote char, and trailing garbage after quotes", () => {
    const doc = [
      "---",
      'unclosed_double: "missing end quote',
      "unclosed_single: 'missing end quote",
      'lone_double: "',
      "lone_single: '",
      'trailing_text: "closed" extra_tokens',
      "---",
      "body",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.closed, true);
    assert.equal(parsed.errors.length, 5);
    assert.equal(parsed.errors[0].line, 2);
    assert.match(parsed.errors[0].message, /unterminated/i);
    assert.equal(parsed.errors[1].line, 3);
    assert.match(parsed.errors[1].message, /unterminated/i);
    assert.equal(parsed.errors[2].line, 4);
    assert.equal(parsed.errors[3].line, 5);
    assert.equal(parsed.errors[4].line, 6);
    assert.match(parsed.errors[4].message, /trailing/i);
  });

  test("preserves UTF-8 multibyte strings across scalars, lists, and body", () => {
    const doc = [
      "---",
      "name: unicode-skill",
      'description: "Validación rápida — 日本語スキル 🚀 café naïve"',
      "agents:",
      '  - "αβγ"',
      "  - '中文'",
      "---",
      "# 标题 🚀\nContenido en español.",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.data.description, "Validación rápida — 日本語スキル 🚀 café naïve");
    assert.deepEqual(parsed.data.agents, ["αβγ", "中文"]);
    assert.equal(parsed.body, "# 标题 🚀\nContenido en español.");
  });
});

describe("parseFrontmatter — block scalars and chomping indicators", () => {
  test("handles literal block chomping indicators: |- (strip), | (clip), |+ (keep)", () => {
    const doc = [
      "---",
      "strip_val: |-",
      "  line one",
      "  line two",
      "",
      "",
      "clip_val: |",
      "  line one",
      "  line two",
      "keep_no_extra: |+",
      "  line one",
      "  line two",
      "keep_with_blanks: |+",
      "  line one",
      "  line two",
      "",
      "",
      "---",
      "body",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.data.strip_val, "line one\nline two");
    assert.equal(parsed.data.clip_val, "line one\nline two");
    assert.equal(parsed.data.keep_no_extra, "line one\nline two\n");
    assert.equal(parsed.data.keep_with_blanks, "line one\nline two\n\n\n");
  });

  test("handles folded block chomping indicators (>, >-, >+) and internal paragraph breaks", () => {
    const doc = [
      "---",
      "folded_default: >",
      "  first sentence",
      "  second sentence",
      "",
      "  second paragraph",
      "folded_strip: >-",
      "  alpha",
      "  beta",
      "",
      "folded_keep: >+",
      "  gamma",
      "  delta",
      "",
      "---",
      "body",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.data.folded_default, "first sentence second sentence\nsecond paragraph");
    assert.equal(parsed.data.folded_strip, "alpha beta");
    assert.equal(parsed.data.folded_keep, "gamma delta\n\n");
  });

  test("handles empty block scalars and uneven deeper indentation cleanly", () => {
    const doc = [
      "---",
      "empty_strip: |-",
      "",
      "empty_keep: |+",
      "",
      "",
      "indented_code: |",
      "    function demo() {",
      "      return 42;",
      "    }",
      "---",
      "body",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.data.empty_strip, "");
    assert.equal(parsed.data.empty_keep, "\n\n");
    assert.equal(parsed.data.indented_code, "function demo() {\n  return 42;\n}");
  });
});

describe("parseFrontmatter — CRLF, boundaries, nested blocks, and error contracts", () => {
  test("normalizes CRLF line endings identically to LF", () => {
    const lf = "---\nname: crlf-check\ndescription: >-\n  one\n  two\n---\nLine A\nLine B\n";
    const crlf = lf.replaceAll("\n", "\r\n");

    const parsedLf = parseFrontmatter(lf);
    const parsedCrlf = parseFrontmatter(crlf);
    assert.deepEqual(parsedCrlf.data, parsedLf.data);
    assert.equal(parsedCrlf.endLine, parsedLf.endLine);
    assert.equal(parsedCrlf.bodyStart, parsedLf.bodyStart);
    assert.equal(parsedCrlf.body, parsedLf.body);
  });

  test("handles empty string, missing fence, empty frontmatter block, and EOF fence without trailing newline", () => {
    assert.deepEqual(parseFrontmatter(""), { present: false });
    assert.deepEqual(parseFrontmatter("   \n# Heading"), { present: false });

    const emptyBlock = parseFrontmatter("---\n---");
    assert.equal(emptyBlock.present, true);
    assert.equal(emptyBlock.closed, true);
    assert.deepEqual(emptyBlock.data, {});
    assert.equal(emptyBlock.body, "");

    const commentOnlyNested = parseFrontmatter("---\ntools: # inline comment\n  # nested comment\n  - Read\n---\n# Body");
    assert.deepEqual(commentOnlyNested.data.tools, ["Read"]);
  });

  test("records line-accurate errors for top-level indent, missing colon, and unclosed quote in nested list", () => {
    const doc = [
      "---",
      "  bad_top_indent: 1",
      "missing_colon_line",
      "tools:",
      '  - "unclosed_list_item',
      "---",
      "body",
    ].join("\n");

    const parsed = parseFrontmatter(doc);
    assert.equal(parsed.errors.length, 3);
    assert.deepEqual(parsed.errors[0], { line: 2, message: "unexpected indentation at top level" });
    assert.deepEqual(parsed.errors[1], { line: 3, message: "expected 'key: value'" });
    assert.equal(parsed.errors[2].line, 5);
  });

  test("rejects non-string inputs with TypeError", () => {
    assert.throws(() => parseFrontmatter(null), TypeError);
    assert.throws(() => parseFrontmatter(undefined), TypeError);
    assert.throws(() => parseFrontmatter(123), TypeError);
    assert.throws(() => parseFrontmatter(false), TypeError);
  });
});
