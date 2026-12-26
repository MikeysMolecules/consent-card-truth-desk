# Consent Card Truth Desk

Live sites:
- Origin A (Consent Card Truth Desk): https://consent-truth.intergalacticunlimited.com/
- Origin B (Partner Fulfillment Peer): https://partner-peer.intergalacticunlimited.com/

When a website's browser assistant asks to contact another website on your behalf, legacy consent cards silently chop off the request after 140 characters and even prompt you to approve partner sites that the site's own security policy is about to refuse. Run Consent Card Truth Desk in your browser—or import its zero-dependency `consentPreview.js` module or CLI in your own Open Agentic Web site or coding agent—to show the entire request payload, enforce `allowed_peers` before prompting, and require explicit confirmation on irreversible actions.

## What Ships in This Repository

1. **`site-a-desk/` (Origin A — Consent Card Truth Desk):** Conforming static Open Agentic Web site with interactive Consent Card Truth Tester, side-by-side legacy 140-character vs full-disclosure comparison, snapshot-ready result card (`Copy Image` PNG export + `Copy Link` permalink), and a patched browser runtime.
2. **`site-b-peer/` (Origin B — Partner Fulfillment Peer):** Second conforming static Open Agentic Web site designed for a separate origin, publishing its own `agent-manifest.json`, resolved `partner_fulfillment_peer.network.json`, closed `allowed_peers` policy, and frameable `bridge/action-bridge.html`.
3. **`src/consentPreview.js` & `bin/consent-card-truth.mjs`:** Reusable zero-dependency ES module (browser + Node 20+) and offline CLI implementing:
   - **Full Request Disclosure (Issue #384):** Never silently slices at 140 characters; reports exact character count, UTF-8 byte size, and highlights any text past 140 characters.
   - **Pre-Prompt `allowed_peers` Enforcement (Issue #300):** Checks `allowed_peers` and `peer_policy.deny_origins` before rendering any consent card so refused peers fail closed without wasting visitor consent.
   - **Irreversible Action Confirmation Gate:** Classifies actions (`read_only`, `reversible_write`, `irreversible_external`) and requires explicit visitor review plus confirmation phrase before irreversible actions proceed.

## Quick Start (Local Two-Origin Demo)

Serve `site-a-desk/` and `site-b-peer/` on two separate local origins with `Access-Control-Allow-Origin: *`:

```bash
# Terminal 1 (Origin A: http://127.0.0.1:4101)
node tests/dev_server.mjs site-a-desk 4101

# Terminal 2 (Origin B: http://127.0.0.1:4102)
node tests/dev_server.mjs site-b-peer 4102
```

## Reusable Module & CLI Usage

```js
import { evaluateConsentGate } from "./src/consentPreview.js";

const verdict = evaluateConsentGate({
  callerOrigin: "http://127.0.0.1:4101",
  targetOrigin: "http://127.0.0.1:4102",
  allowedPeers: ["http://127.0.0.1:4102"],
  peerPolicy: { mode: "closed", deny_origins: [] },
  actionName: "commit_partner_dispatch",
  requestText: "Full untruncated partner request payload..."
});
```

```bash
node bin/consent-card-truth.mjs \
  --manifest site-a-desk/agent-manifest.json \
  --caller http://127.0.0.1:4101 \
  --target https://unlisted-broker.example \
  --request "Check slot availability"
```

## Testing

```bash
npm test
```

## License & Attribution

- Project code, UI, tests, and `src/consentPreview.js`: **MIT License** (see `LICENSE`).
- Reference Open Agentic Web browser runtime in `site-a-desk/runtime/` and `site-b-peer/runtime/`: **Apache-2.0 License** (see `runtime/LICENSE.txt`), patched for issues #384 and #300.

### CLI Exit Codes

- `0`: `allow` (or `--help`)
- `1`: unreadable or malformed manifest / CLI error
- `2`: `block_policy` (refused by `allowed_peers` or `deny_origins` before prompting)
- `3`: `prompt_consent` or `require_explicit_confirmation` (visitor approval still required)
