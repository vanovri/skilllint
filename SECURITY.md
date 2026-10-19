# Security policy

`skilllint` parses untrusted text files. It does not execute skill content, does not fetch URLs and does not write outside the optional SARIF path.

## Supported versions

Only the latest release receives fixes.

## Reporting

Open a private security advisory on GitHub, or email the maintainer listed in `package.json`. Please include:

- the smallest `SKILL.md` that reproduces the issue,
- the exact command,
- the observed and expected behaviour,
- the Node version and operating system.

Do not include secrets or private skill content. You should receive an acknowledgement within 7 days.

## Scope

In scope: parser crashes on malformed frontmatter, path traversal through reference checks, denial of service through pathological input size, and SARIF output that could be misinterpreted by code scanning.

Out of scope: disagreements about rule severities, and vulnerabilities in third-party tools that consume the SARIF file.
