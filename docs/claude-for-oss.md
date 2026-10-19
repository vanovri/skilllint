# Claude for Open Source — application pack

Facts below are taken from the official program page and terms (read 2026-10-19):

- [Claude for Open Source](https://claude.com/contact-sales/claude-for-oss) — 6 months of Claude Max 20x, up to 10,000 recipients, rolling review.
- [Program terms](https://www.anthropic.com/claude-for-oss-terms) — eligibility, one subscription per person, honest-metrics clause.
- Application form per the terms: `claude.com/open-source-max` (GitHub sign-in).

## 1. Eligibility map

The program requires **one** Maintainer Track criterion (or a discretionary Ecosystem Impact case) **plus** the general requirements.

| Criterion | Threshold | `skilllint` today |
| --- | --- | --- |
| Dependent repositories | 500+ | 0 — new repository |
| Dependent packages | 100+ | 0 |
| Monthly downloads | 200,000+ | 0 — not published yet |
| Foundation / language maintainer | listed committer | Not claimed |
| Merged PRs elsewhere | 100+ in 12 months | Verify own GitHub profile; not asserted here |
| External contributors | 20+ merged in 12 months | 0 — new repository |
| OpenSSF criticality | 0.4+ | Not scored |

**Honest conclusion:** no new repository can qualify on day one. `skilllint` is a credible **Ecosystem Impact Track** candidate once it is published, used by skill authors in CI, and has real external contributors. The application should describe the project and its adoption, not imply metrics it does not have.

General requirements to keep in mind: 18+, GitHub account at least two years old, public OSS activity in the last 90 days, an OSI-approved licence (MIT here), and a supported country of residence.

## 2. Why this project can matter

Agent Skills are folders, not packages. There is no registry that rejects a broken `SKILL.md`, no compiler that checks the frontmatter, and no shared CI gate for size or broken references. Every skill author and every agent runtime re-implements the same checks.

`skilllint` is deliberately small: zero dependencies, one parser, one rule table, text/JSON/SARIF output, a composite GitHub Action, and a library export. That makes it cheap to adopt in exactly the place where the ecosystem currently has no standard gate — skill repositories and registries.

Evidence that it works on real material: a local corpus of **173 skills** lints in under a second with 0 errors and 35 warnings, and two false-positive classes found during that run were fixed with regression tests.

## 3. 90-day adoption plan

Goals, not promises:

1. **Publish** `skilllint@0.1.0` to npm and cut a GitHub release with the packed tarball.
2. **One-line adoption:** keep `npx skilllint` and the Action working without config; add copy-paste CI snippets for repos that store skills.
3. **Integrations:** open issues/PRs with skill registries, "awesome agent skills" lists, and agent frameworks that load `SKILL.md` folders.
4. **Docs that answer search queries:** “validate SKILL.md”, “skilllint GitHub Action”, “agent skills CI”, “SKILL.md frontmatter”.
5. **Community:** `good first issue` labels for new rules, a rule-proposal template, and a public changelog.
6. **Measure honestly:** downloads from npm, unique cloners, external PR authors, and SARIF uploads if users share them. No purchased stars, no bot traffic, no contribution-graph padding — the terms explicitly disqualify inflated metrics.

Realistic metrics to re-evaluate at day 90: npm downloads, 3–10 external contributors, adoption in at least a few public skill repositories. If those do not materialise, the right move is to keep improving the tool, not to overstate it in an application.

## 4. Application draft (≤500 words)

> I maintain **skilllint**, a zero-dependency linter and CI gate for Agent Skills (`SKILL.md`), the folder format used by Claude, Codex and other agent runtimes.
>
> Skills have no registry or compiler. A typo in `name`, a missing `description`, a broken `references/` link, or a 12,000-word body is discovered only when an agent loads the skill in production. `skilllint` turns those failure modes into deterministic diagnostics with line numbers, JSON and SARIF output, and a composite GitHub Action that runs in one step. It is also importable as a library for registries and editors.
>
> The tool is intentionally small: no runtime dependencies, a strict YAML subset that reports what it cannot parse instead of guessing, no network access, and no auto-fix. I dogfooded it on a local collection of 173 skills, found two false-positive classes (template placeholders and opaque `metadata`), and fixed both with regression tests.
>
> I plan to use Claude Max to keep the rule set accurate as the format evolves, to review external rule proposals, and to write migration notes for skill authors — the maintenance work that does not fit into short bursts.
>
> Why this is ecosystem infrastructure: every team publishing skills either writes these checks privately or ships broken skills. A shared, boring, offline linter gives the ecosystem a common floor, the same way a linter did for JavaScript or Ruff did for Python. Adoption is the goal, so the tool stays dependency-free and usable with `npx` and a single Action step.
>
> I am not claiming metrics the project does not have yet. At the time of writing, `skilllint` is a new MIT-licensed repository with a released v0.1.0, 26 tests, SARIF support, and a published corpus report. I am applying under the Ecosystem Impact Track because a shared validation layer for agent skills is infrastructure that the ecosystem will depend on, and I intend to maintain it in public with external contributors.
>
> [Add: npm package URL, release URL, adoption numbers, external contributors, and any of your existing open-source contribution evidence that meets the Maintainer Track.]

Replace the bracketed line with real numbers before submitting. Do not submit placeholder text.

## 5. Submission checklist

- [ ] Publish the npm package (`npm publish --access public`).
- [ ] GitHub release `v0.1.0` with the `.tgz` and `SHA256SUMS`.
- [ ] Repository topics: `agent-skills`, `claude`, `linter`, `sarif`, `ci`.
- [ ] Pin the Action example to the released tag.
- [ ] Add at least one real-world adopters section once a project uses it.
- [ ] Confirm GitHub account age, 90-day public activity, and OSI licence.
- [ ] Re-read the terms; do not inflate downloads, stars, contributors or commits.
- [ ] Submit at `claude.com/open-source-max` with the 500-word explanation above, trimmed to the form limit.

## 6. Integrity notes

- The program evaluates “the substance of the underlying activity” and may discount automated or trivial contributions (terms §2.1, §7). This pack deliberately separates what exists from what is planned.
- The six-month benefit ends automatically; there is no renewal entitlement (terms §4.3).
- Acceptance is discretionary even when a threshold is met (terms §3.2).
