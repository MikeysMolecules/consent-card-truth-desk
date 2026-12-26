# AGENTS.md

Instructions for AI coding agents and human contributors working in this repository.

## 1. Project overview

Consent Card Truth Desk is two linked browser sites that show the full partner request before a person approves it, refuse partners that the site's own policy blocks, and ask for confirmation before actions that cannot be undone. It also ships a reusable module and a command-line checker.

The `README.md` must keep a plain-English explanation of the problem and the result near the top: zero unexplained jargon, zero public currency pricing, and zero client names.

## 2. Install, build, and test commands

Use these exact commands. Do not invent alternatives.

```bash
# Install: no install step, zero dependencies (Node.js 20 or newer)

# Build: no build step

# Test (verified: 29 tests pass)
npm test

# Local two-origin demo
node tests/dev_server.mjs site-a-desk 4101
node tests/dev_server.mjs site-b-peer 4102

# Command-line checker
node bin/consent-card-truth.mjs --manifest site-a-desk/agent-manifest.json --caller http://127.0.0.1:4101 --target https://unlisted-broker.example --request "Check slot availability"
```

Entrypoint: `bin/consent-card-truth.mjs`. The two sites live in `site-a-desk/` and `site-b-peer/`.

## 3. Fresh-build real-input smoke test

Before calling a change done, run the tool from a fresh clone or fresh build against real input, not only synthetic unit fixtures. A pass that uses only synthetic inputs does not count.

```bash
git clone https://github.com/MikeysMolecules/consent-card-truth-desk.git && cd consent-card-truth-desk
npm test
# Run the two-origin demo and send a real partner request from site A to site B; confirm the full request is shown before approval
```

## 4. Off-world adversarial "break-it" pass

Run an adversarial pass on separate compute (a detached batch or free cloud runner), not interactively on the maintainer's machine. Cover, as relevant:

- Malformed, truncated, oversized, and wrong-type inputs
- Boundary values and size caps
- Regular expression denial of service (catastrophic backtracking)
- Prototype pollution (`__proto__`, `constructor`, `prototype` keys)
- Path traversal, command injection, and unsafe URL fetching

Every bug found gets a regression test in the test suite.

## 5. 3-layer prerelease security gate

Before any public launch or release, this project must pass a 3-layer security gate:

1. Layer 1: deterministic static analysis, secret and personal data scan, unsafe outbound request (SSRF) check, and dependency audit.
2. Layer 2: manual defensive code review of the source and the release diff.
3. Layer 3: live defensive endpoint check of the deployed site or API (TLS, security headers, CORS, method handling, error leakage). Read-only, with no exploit payloads.

A release passes only with no open HIGH or CRITICAL findings in any layer.

## 6. Hard security and hygiene rules

- Zero secrets, tokens, API keys, passwords, personal phone numbers, private emails, or client names in code, commits, docs, tests, or logs.
- Never force-push, and never rewrite published history.
- Never commit local work folders, proof folders, build output, or environment files.
- Promote any mistake caught twice from prose into a deterministic script, test, or CI check.
- Track test and build elapsed runtime as a first-class metric and report it with results.
- Any exception to a rule or finding must expire and carry both `approved_by=<name>` and `until=YYYY-MM-DD`. An exception missing either field, or past its date, is invalid.
- Keep changes small and scoped. Commit only the files the change needs.
