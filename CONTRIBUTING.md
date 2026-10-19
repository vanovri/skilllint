# Contributing

Thanks for helping. This project stays small on purpose: zero runtime dependencies, one parser, one rule table.

## Setup

```sh
git clone https://github.com/vanovri/skilllint
cd skilllint
npm test
```

Node 18+ is the only requirement. There is no install step and no build step.

## Adding a rule

1. Add the id, severity and summary to `RULES` in `src/rules.mjs`.
2. Emit the diagnostic with a file and a 1-based line number.
3. Add at least one test in `tests/skilllint.test.mjs` that fails without the change.
4. Update the rules table in `README.md`.

Rules must be deterministic, offline and explainable in one sentence. No auto-fix.

## Changing the parser

The YAML subset is deliberately strict. If a structure is not understood, produce a diagnostic instead of guessing. Add parser tests for block scalars, quoting and malformed input.

## Reporting a bug

The best report is a minimal `SKILL.md` plus the command and the expected result. Please remove private paths or content from pasted files.

## Commit style

Short imperative subject, then a body explaining the behaviour change. Keep a release note entry in the PR description.
