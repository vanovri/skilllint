# skilllint

A zero-dependency linter and CI gate for **Agent Skills** — the `SKILL.md` folders used by Claude, Codex and other agent runtimes.

```sh
npx skilllint ./skills
```

It checks what actually breaks skills in practice: missing or malformed frontmatter, invalid names, vague descriptions, oversized bodies, broken `references/` links, escaping paths and duplicate skill names across a repo.

```
skilllint 0.1.0 — 173 skills scanned

PASS skills/aws-cdk  score 100
WARN skills/brand  score 88
  skills/brand/SKILL.md:1  warn   REF001  referenced file 'assets/{filename}' does not exist

passed with warnings: 0 errors, 35 warnings, average score 99/100
```

## Why

Agent Skills are folders, not packages: there is no registry to reject a broken skill, no compiler to catch a bad `name`, and no CI convention to stop a 12,000-word `SKILL.md` from being loaded into a context window. `skilllint` is the smallest useful gate you can add in one line.

- **Zero runtime dependencies.** One Node file set, no YAML library, no network calls.
- **Fast.** 173 real skills lint in well under a second.
- **CI-native.** Text, JSON and **SARIF 2.1.0**, plus a composite GitHub Action.
- **Library too.** `import { lintPaths } from "skilllint"` if you build a skill registry or editor.
- **Strict by design.** Unsupported YAML is reported, never reinterpreted. There is no auto-fix that silently rewrites your instructions.

## Install and run

Node 18+.

```sh
npx skilllint .                       # lint every SKILL.md under the current tree
npx skilllint ./skills ./vendor-skills
npx skilllint ./skills --format json
npx skilllint ./skills --format sarif --sarif skilllint.sarif
npx skilllint ./skills --strict       # warnings fail the build
```

As a dependency:

```sh
npm install --save-dev skilllint
```

```json
{
  "scripts": {
    "lint:skills": "skilllint ./skills --strict"
  }
}
```

Programmatic use:

```js
import { lintPaths, formatSarif } from "skilllint";

const report = lintPaths(["./skills"], { strict: true });
for (const result of report.results) {
  for (const diagnostic of result.diagnostics) {
    console.log(result.file, diagnostic.ruleId, diagnostic.message);
  }
}
process.exitCode = report.errors > 0 ? 1 : 0;
```

## Rules

| Rule | Severity | Checks |
| --- | --- | --- |
| `FM001` | error | `SKILL.md` starts with a YAML frontmatter block |
| `FM002` | error | the block is terminated by `---` |
| `FM003` | error | frontmatter lines are `key: value`, with no duplicates |
| `NAME001` | error | `name` exists |
| `NAME002` | error | `name` is lowercase letters, digits and single hyphens |
| `NAME003` | warning | directory name matches `name` |
| `NAME004` | error | `name` is at most 64 characters |
| `DESC001` | error | `description` exists |
| `DESC002` | warning | `description` is at least 20 characters |
| `DESC003` | error | `description` is at most 1024 characters |
| `BODY001` | error | the body is not empty |
| `BODY002` | warning | body stays inside the byte budget (`--max-bytes`, default 100 KB) |
| `BODY003` | warning | body stays inside the word budget (`--max-words`, default 5,000) |
| `REF001` | warning | relative links and `references/`, `assets/`, `scripts/` paths exist |
| `REF002` | error | references do not escape the skill directory |
| `META001` | warning | frontmatter keys are known |
| `META002` | warning | non-`metadata` nested structures are shallow enough to verify |
| `DUPE001` | error | the same `name` is not used by two skills in one scan |

Template placeholders such as `references/{sub-skill-id}.md` or `scripts/<file>` are ignored, because they are patterns rather than files.

## GitHub Action

```yaml
name: skills
on: [push, pull_request]

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: vanovri/skilllint@v0.1.0
        with:
          paths: ./skills
          strict: true
          sarif-file: skilllint.sarif
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: skilllint.sarif
```

Inputs: `paths` (default `.`), `strict` (default `false`), `sarif-file` (optional), `version` (reserved).

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | no errors; warnings allowed unless `--strict` |
| 1 | lint errors, or warnings under `--strict` |
| 2 | usage or filesystem error, including “no SKILL.md found” unless `--allow-empty` |

## Dogfooding

The tool was run against a local collection of **173 real Agent Skills**:

| Metric | Result |
| --- | --- |
| Skills scanned | 173 |
| Errors | 0 |
| Warnings | 35 |
| Average score | 99/100 |
| Most common warning | 29 unresolved references, 6 over the 5,000-word budget |

The aggregate is in [docs/corpus-report.json](docs/corpus-report.json); no skill text or private path is published. Two false-positive classes found by that run — template placeholders and opaque `metadata` — are fixed and covered by tests.

## Design

- Frontmatter is parsed by a deliberately small YAML subset: scalars, quotes, lists, one-level maps and `|`/`>` block scalars. Anything else is a diagnostic.
- Discovery walks directories, accepts a single `SKILL.md`, skips `node_modules`, `.git`, build and virtualenv trees, and never follows symlinks.
- Scores start at 100: `-15` per error, `-4` per warning, floored at zero. The score is a communication aid, not a quality metric.
- No network access, no telemetry, no writes except the optional SARIF file.

## Limits

- This is not an official Anthropic validator; the rules follow the public Agent Skills conventions and are intentionally opinionated about size.
- Only the documented YAML subset is parsed; anchors, tags and multi-document streams are out of scope.
- Reference checks look at Markdown links and backticked `references/`, `assets/` and `scripts/` paths, not arbitrary prose mentions.
- Word counts are whitespace-based.
- No auto-fix. Rewriting agent instructions automatically is riskier than reporting them.

## Contributing

Run `npm test` (26 tests, no install step). Add a fixture for every rule change. Bug reports with a minimal failing `SKILL.md` are the most useful kind. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

MIT — see [LICENSE](LICENSE).
