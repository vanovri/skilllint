# Refactor & QA Verification Changelog (`skilllint`)

## 1. Branch & Git Safety Summary

| Property | Value |
| --- | --- |
| Original Branch | `main` (`d60b35e`) |
| Pre-Refactor Backup Stash | `stash@{0}: On main: pre-refactor-backup-snapshot` |
| Refactoring Branch | `codex/auto-refactor-and-tests` |
| Backward Compatibility | 100% preserved across `src/index.mjs` exports, `skilllint` CLI flags/exit codes, SARIF 2.1.0 schema, and zero runtime dependencies |

---

## 2. Modified & Added Files

| File | Status | Summary of Changes |
| --- | --- | --- |
| `src/frontmatter.mjs` | Modified | Added `@ts-check` JSDoc contracts; fixed dead identical ternary in `parseBlockScalar()` so YAML chomping indicators (`-` strip, `+` keep, default clip) work per spec; returned `body` and `byteLength` directly from `parseFrontmatter()`; decomposed scalar/block/list parsers into focused helpers. |
| `src/lint.mjs` | Modified | Added `@ts-check` JSDoc contracts; replaced `statSync` with `lstatSync` in `walk()` and `discoverSkills()` so symlinks are skipped rather than dereferenced; decomposed directory traversal and skill loading with structured `ENOENT`/`EACCES`/`ELOOP` resilience. |
| `src/rules.mjs` | Modified | Added `@ts-check` JSDoc contracts; replaced `decodeURI` with `decodeURIComponent` in `checkReferences()` so percent-encoded path traversal (`..%2F`, `..%5C`) emits error `REF002` instead of missing-file warning `REF001`; replaced `.trim().split(/\s+/)` array allocation with `countWords()` over `matchAll(/\S+/g)` and reused single-pass `Buffer.byteLength`; guarded `addDuplicateDiagnostics()` against grouping unnamed skills. |
| `src/report.mjs` | Modified | Added `@ts-check` JSDoc contracts and decomposed text, JSON, and SARIF 2.1.0 formatters (`100%` line, branch, and function coverage). |
| `src/cli.mjs` | Modified | Added `@ts-check` JSDoc contracts; hardened numeric flag validation (`--max-bytes`, `--max-lines`, `--max-words`); decomposed `parseArgs()`, `run()`, and `isDirectExecution()` for cross-platform Windows/POSIX invocation. |
| `src/index.mjs` | Modified | Added `@ts-check` JSDoc re-export annotations (`100%` coverage). |
| `action.yml` | Modified | Enabled `set -f` (`noglob`) and quoted path arguments safely in the GitHub Actions composite step. |
| `package.json` | Modified | Updated `"test": "node --test"` so all test suites in `tests/*.test.mjs` execute automatically. |
| `jsconfig.json`, `tsconfig.json`, `eslint.config.mjs`, `types/` | Added | Configured strict JSDoc TypeScript checking (`tsc --noEmit`) and ESLint v10 rules. |
| `tests/frontmatter.test.mjs` | Added | Unit tests for YAML scalars, escapes, block chomping (`|-`, `|+`, `|`, `>-`, `>+`, `>`), lists, maps, CRLF, and UTF-8. |
| `tests/lint-discovery.test.mjs` | Added | Unit tests for `discoverSkills`, `lstatSync` symlink skipping, vendor directory exclusion, and unreadable file resilience. |
| `tests/rules.test.mjs` | Added | Unit tests for all lint rules (`NAME*`, `DESC*`, `BODY*`, `META*`, `REF001`/`REF002` including `..%2F` and `..%5C`, `DUPE001`). |
| `tests/report-cli.test.mjs` | Added | Unit tests for text/JSON/SARIF formatters, CLI flag parsing, exit codes, and `action.yml` shell safety. |

---

## 3. Architectural, Security & Performance Improvements

1. **Symlink Cycle & Broken-Symlink Safety (`src/lint.mjs`):** Replaced `statSync` (which dereferences symlinks before checking `isSymbolicLink()`, making the check dead code) with `lstatSync` in `walk()` and `discoverSkills()`.
2. **YAML Block Scalar Chomping Fix (`src/frontmatter.mjs`):** Fixed `chomping === '-' ? ... : ...` where both branches previously returned the exact same `.replace(/\n+$/, '')` expression; `-` now strips all trailing newlines, `+` preserves trailing newlines, and default clip preserves a single trailing newline.
3. **Percent-Encoded Path Traversal Detection (`src/rules.mjs`):** Switched `decodeURI(cleanTarget)` to `decodeURIComponent(cleanTarget)` inside `checkReferences()` so `..%2Fsecret.md` and `..%5Csecret.md` are decoded and caught by the `REF002` root-escape boundary check.
4. **Zero-Allocation Word Counting & Single-Pass Byte Sizing (`src/rules.mjs`, `src/frontmatter.mjs`):** Eliminated redundant `Buffer.byteLength` calls, duplicate frontmatter regex stripping, and `.split(/\s+/)` array allocations.

---

## 4. Before vs. After Test Suite & Coverage Metrics

| Module | Before Line % | Before Branch % | Before Funcs % | After Line % | After Branch % | After Funcs % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `src/cli.mjs` | 83.45% | 78.13% | 100.00% | **98.55%** | **92.39%** | **100.00%** |
| `src/frontmatter.mjs` | 91.43% | 87.04% | 100.00% | **97.79%** | **92.91%** | **100.00%** |
| `src/index.mjs` | — | — | — | **100.00%** | **100.00%** | **100.00%** |
| `src/lint.mjs` | 86.07% | 67.50% | 90.00% | **97.84%** | **91.76%** | **100.00%** |
| `src/report.mjs` | 98.70% | 91.67% | 100.00% | **100.00%** | **100.00%** | **100.00%** |
| `src/rules.mjs` | 93.66% | 79.17% | 90.00% | **98.66%** | **93.70%** | **100.00%** |
| **ALL FILES** | **90.34%** | **80.45%** | **95.24%** | **98.43%** | **93.53%** | **100.00%** |

- **Tests:** `21 passed` -> **`59 passed` (`0 failed`, 10 suites)**
- **Line Coverage:** **`90.34%` -> `98.43%`** | **Branch Coverage:** **`80.45%` -> `93.53%`** | **Function Coverage:** **`95.24%` -> `100.00%`**

### Verification Commands & Exit Codes

```powershell
# 1. Node Test Suite + Coverage -> Exit Code: 0 (59 passed, 98.43% line / 100% func coverage)
node --test --experimental-test-coverage

# 2. TypeScript JSDoc Type Checker -> Exit Code: 0
C:\Users\ardhy\.gemini\antigravity\brain\7b19fb5e-cc47-425f-9713-ee64d56c8136\scratch\qa-tools\qa-node\node_modules\.bin\tsc.cmd --noEmit

# 3. ESLint -> Exit Code: 0
C:\Users\ardhy\.gemini\antigravity\brain\7b19fb5e-cc47-425f-9713-ee64d56c8136\scratch\qa-tools\qa-node\node_modules\.bin\eslint.cmd src tests
```
