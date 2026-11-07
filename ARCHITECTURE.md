# Architecture — `skilllint`

`skilllint` is a zero-dependency Node.js (`>=18`, native ESM) static analyzer, CLI gate, programmatic library, and composite GitHub Action for validating Agent Skills (`SKILL.md` directories). It enforces an 18-rule quality and security rubric covering YAML frontmatter syntax, naming conventions, description specificity, size budgets, path-traversal-safe asset references, and cross-tree duplicate skill names, emitting human-readable ANSI text, structured JSON, or SARIF 2.1.0 reports.

---

## 1. System Context & Data Flow

```mermaid
graph TD
    User["Developer / CI Runner"] -->|"CLI argv"| CLI["src/cli.mjs (parseArgs + run)"]
    GH["GitHub Actions Workflow"] -->|"action.yml inputs"| CLI
    LibCaller["Node.js Consumer / tools/corpus_report.mjs"] -->|"ESM import"| Index["src/index.mjs (Public API)"]

    CLI --> Lint["src/lint.mjs (discoverSkills + lintPaths)"]
    Index --> Lint
    Index --> FM["src/frontmatter.mjs (parseFrontmatter)"]
    Index --> Rules["src/rules.mjs (lintSkill + RULES)"]
    Index --> Report["src/report.mjs (format / Text / JSON / SARIF)"]

    subgraph DiscoveryAndParsing["Discovery & Parsing"]
        Lint -->|"Recursive walk (SKIP_DIRS + exclude)"| FS["Local Filesystem (SKILL.md + assets)"]
        Lint -->|"Raw UTF-8 text"| FM
    end

    subgraph ValidationEngine["Rule & Cross-Skill Engine"]
        Lint -->|"Parsed frontmatter + body"| Rules
        Rules -->|"existsSync / statSync containment check"| FS
        Rules -->|"addDuplicateDiagnostics (DUPE001)"| Lint
    end

    Lint -->|"Aggregated report object"| CLI
    CLI -->|"--format text|json|sarif"| Report
    CLI -->|"Optional --sarif <file>"| SarifOut["SARIF 2.1.0 Artifact (.sarif)"]
    Report -->|"Formatted output"| Stdout["stdout + Exit Code (0 / 1 / 2)"]
```

---

## 2. Execution & Lint Pipeline

```mermaid
sequenceDiagram
    participant Caller as "CLI / GitHub Action"
    participant CLI as "src/cli.mjs::run()"
    participant Lint as "src/lint.mjs::lintPaths()"
    participant FM as "src/frontmatter.mjs::parseFrontmatter()"
    participant Rules as "src/rules.mjs::lintSkill()"
    participant Rep as "src/report.mjs::format()"

    Caller->>CLI: Invoke skilllint [paths...] [options]
    CLI->>CLI: parseArgs(argv)
    alt Invalid CLI flag or missing argument value
        CLI-->>Caller: Write usage error to stderr + return exit code 2
    end
    CLI->>Lint: lintPaths(paths, {strict, maxBytes, maxWords, exclude, allowEmpty, cwd})
    Lint->>Lint: discoverSkills(paths) skipping SKIP_DIRS & excluded substrings
    alt Missing path (ENOENT) or zero SKILL.md without --allow-empty (ENOSKILLS)
        Lint-->>CLI: Throw coded Error
        CLI-->>Caller: Write error to stderr + return exit code 2
    end
    loop Every discovered SKILL.md (sorted lexicographically)
        Lint->>FM: parseFrontmatter(text)
        FM-->>Lint: {present, closed, data, keyLines, errors, endLine, bodyStart}
        Lint->>Rules: lintSkill(skill, {maxBytes, maxWords})
        Rules->>Rules: Check FM001-FM003, NAME001-NAME004, DESC001-DESC003
        Rules->>Rules: Check BODY001-BODY003, META001-META002, REF001-REF002
        Rules-->>Lint: Per-skill result {diagnostics, errors, warnings, score, ok}
    end
    Lint->>Rules: addDuplicateDiagnostics(results) for DUPE001 across scanned set
    Lint-->>CLI: Aggregated report {version, scanned, errors, warnings, score, failed, results}
    opt options.sarif provided
        CLI->>Rep: format(report, "sarif")
        CLI->>CLI: writeFileSync(options.sarif)
    end
    CLI->>Rep: format(report, options.format, {color})
    Rep-->>CLI: Serialized text / JSON / SARIF string
    CLI-->>Caller: Write stdout (unless --quiet & 0 errors) + exit 0 or 1
```

---

## 3. Detailed Module Breakdown

| File | Responsibility |
| :--- | :--- |
| `src/index.mjs` | Public ESM package entry point (`"exports": { ".": "./src/index.mjs" }`). Re-exports `lintPaths`, `discoverSkills`, `lintSkill`, `RULES`, `VERSION`, `parseFrontmatter`, `formatReport`, `formatText`, `formatJson`, and `formatSarif`. |
| `src/cli.mjs` | Executable CLI entry point (`bin.skilllint`). Implements zero-dependency `parseArgs(argv)` flag validation and `run(argv, context)` orchestration with injectable `stdout`, `stderr`, and `cwd` streams for in-process testing, `NO_COLOR`/TTY detection, dual `--sarif` file emission, and deterministic exit code mapping (`0`, `1`, `2`). |
| `src/frontmatter.mjs` | Dependency-free, strict YAML-subset parser (`parseFrontmatter`). Recognizes `---` opening fences, `---`/`...` closing fences, single/double-quoted scalars with escape sequences, inline `#` comments, 1-level lists (`- item`), 1-level maps (`key: value`), and literal/folded block scalars (`|`, `>`, `|-`, `>-`, `|+`, `>+`). Tracks 1-based source line numbers (`keyLines`) and records structural anomalies as explicit diagnostics rather than guessing. |
| `src/lint.mjs` | Filesystem discovery and batch lint coordinator. Defines `SKIP_DIRS` (`node_modules`, `.git`, `.venv`, `dist`, `build`, etc.), walks directory trees (`discoverSkills`), normalizes workspace-relative POSIX display paths (`displayPath`), invokes `parseFrontmatter` + `lintSkill` per skill, applies cross-skill `addDuplicateDiagnostics`, and computes aggregate error/warning counts and mean quality score (`0`–`100`). |
| `src/rules.mjs` | Canonical rule catalog (`RULES`, `KNOWN_KEYS`, `VERSION = "0.1.0"`), single-skill validator (`lintSkill`), Markdown/backtick asset reference checker (`checkReferences`), and cross-skill duplicate name detector (`addDuplicateDiagnostics`). Enforces `FM001`–`FM003`, `NAME001`–`NAME004`, `DESC001`–`DESC003`, `BODY001`–`BODY003`, `REF001`–`REF002`, `META001`–`META002`, and `DUPE001`, scoring each skill as `max(0, 100 - 15 * errors - 4 * warnings)`. |
| `src/report.mjs` | Pure formatting layer converting aggregated lint report objects into ANSI/plain terminal summaries (`formatText`), pretty-printed JSON (`formatJson`), or GitHub Code Scanning-compatible SARIF 2.1.0 documents (`formatSarif`). |
| `tools/corpus_report.mjs` | Privacy-preserving dogfood script that lints a local skills directory tree and writes aggregate rule-hit counts only (omitting file paths and skill prose) to `docs/corpus-report.json`. |
| `action.yml` | Composite GitHub Action wrapper mapping `paths`, `strict`, `sarif-file`, and `max-bytes` workflow inputs into `node "$GITHUB_ACTION_PATH/src/cli.mjs"`. |
| `.github/workflows/ci.yml` | GitHub Actions CI matrix running `npm test`, linting `examples/`, and generating a SARIF artifact across `ubuntu-latest`, `macos-latest`, and `windows-latest` on Node 18, 20, and 22. |

---

## 4. State Management, Persistence, Concurrency & Failure Handling

- **Stateless In-Memory Execution:** `skilllint` maintains no daemon, database, or cache state. Every `lintPaths()` invocation constructs isolated `Set`/`Map` structures (`found`, `visited`, `keyLines`, `seen`, `groups`) scoped strictly to that call and garbage-collected upon return.
- **Persistence Boundaries:** All filesystem operations during discovery and rule evaluation are strictly read-only (`readdirSync`, `statSync`, `existsSync`, `readFileSync`). The CLI performs a single opt-in synchronous file write (`writeFileSync`) only when `--sarif <file>` is explicitly passed (`src/cli.mjs:120-127`). `tools/corpus_report.mjs` writes aggregate telemetry to `docs/corpus-report.json`.
- **Concurrency Model:** Single-threaded synchronous Node.js execution. Deterministic `sort()` calls on discovered file paths (`src/lint.mjs:65`), per-skill diagnostics (`src/rules.mjs:160`), and final skill results (`src/lint.mjs:102`) guarantee byte-identical output across OS platforms and directory enumeration orders.
- **Failure & Exit-Code Semantics:**
  - **Exit `0`:** All scanned skills have `0` errors (warnings permitted unless `--strict`), or `0` skills found when `--allow-empty` is active, or `--help` / `--version`.
  - **Exit `1`:** One or more rule errors (`FM*`, `NAME001`/`002`/`004`, `DESC001`/`003`, `BODY001`, `REF002`, `DUPE001`), or one or more warnings when `--strict` is enabled.
  - **Exit `2`:** CLI usage error (`EUSAGE` on invalid flags, non-integer budgets, or passing a non-`SKILL.md` file), nonexistent input path (`ENOENT`), empty scan without `--allow-empty` (`ENOSKILLS`), or SARIF write failure.
- **Path Traversal Containment:** `checkReferences()` (`src/rules.mjs:49-83`) strips URL fragments/queries, ignores external URI schemes (`http:`, `https:`, `mailto:`, `data:`) and `{placeholder}` / `<placeholder>` templates, URI-decodes relative paths, and verifies `resolve(skill.dir, decoded)` remains inside `resolve(skill.dir)` before probing disk existence, flagging escapes with `REF002`.

---

## 5. Running & Verifying Tests Locally

Run the full Node.js built-in test runner suite (covering both baseline tests and audit boundary tests) from `C:\Users\ardhy\Projects\skilllint`:

```powershell
Push-Location C:\Users\ardhy\Projects\skilllint
node --test
Pop-Location
```

Run the `package.json` npm test script or lint the bundled minimal example:

```powershell
Push-Location C:\Users\ardhy\Projects\skilllint
npm.cmd test
node src/cli.mjs examples --strict
Pop-Location
```

## Source crosscheck, 2026-11-08

Source descriptions and proposal removed-lines were crosschecked on 2026-11-08. Test commands are retained for reproduction. Historical test counts are not a fresh run result. 
