import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  buildConsentPreview,
  checkAllowedPeers,
  classifyActionRisk,
  evaluateConsentGate,
  normalizeOrigin,
  safeJsonParse
} from "../src/consentPreview.js";

test("Adversarial: malformed JSON throws fixed 'Malformed JSON' without leaking V8 snippets", () => {
  const badInputs = ["{bad: true}", '{"secret_token": 123', "", "undefined", 42, null];
  for (const raw of badInputs) {
    assert.throws(
      () => safeJsonParse(raw),
      (err) => err instanceof Error && err.message === "Malformed JSON"
    );
  }
});

test("Adversarial: prototype pollution keys are stripped cleanly without polluting Object.prototype", () => {
  const raw = '{"__proto__":{"polluted":true},"constructor":{"prototype":{"evil":1}},"allowed_peers":["http://127.0.0.1:4102"]}';
  const parsed = safeJsonParse(raw);
  assert.equal(({}).polluted, undefined);
  assert.equal(({}).evil, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, "__proto__"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, "constructor"), false);
  assert.deepEqual(parsed.allowed_peers, ["http://127.0.0.1:4102"]);
});

test("Adversarial: oversized 2.5 MB JSON payload is rejected before parsing", () => {
  const huge = '{"data":"' + "A".repeat(2.5 * 1024 * 1024) + '"}';
  assert.throws(
    () => safeJsonParse(huge),
    /maximum allowed size/i
  );
});

test("Adversarial: 100-level deep JSON nesting is rejected", () => {
  const deep = "[".repeat(100) + "1" + "]".repeat(100);
  assert.throws(
    () => safeJsonParse(deep),
    /nesting depth/i
  );
});

test("Adversarial: wildcard, subdomain spoof, userinfo spoof, and scheme bypass attempts fail closed on allowed_peers", () => {
  const allowedPeers = ["https://partner-peer.intergalacticunlimited.com", "http://127.0.0.1:4102"];
  const attacks = [
    "https://*.intergalacticunlimited.com",
    "https://partner-peer.intergalacticunlimited.com.attacker.example",
    "https://evil-partner-peer.intergalacticunlimited.com",
    "https://partner-peer.intergalacticunlimited.com@attacker.example",
    "http://user:pass@127.0.0.1:4102",
    "http://127.0.0.1:41020",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "http://127.0.0.1:4102\r\nX-Forwarded-Host: evil.example"
  ];
  for (const target of attacks) {
    const res = checkAllowedPeers({
      callerOrigin: "http://127.0.0.1:4101",
      targetOrigin: target,
      allowedPeers,
      peerPolicy: { mode: "closed", deny_origins: [] }
    });
    assert.equal(res.allowed, false, "Attack target must be blocked: " + target);
  }
});

test("Adversarial: XSS payloads inside >140-char consent requests and peer labels are preserved as inert text", () => {
  const xssTail = '<img src=x onerror="alert(1)"><script>document.cookie</script>';
  const payload = "S".repeat(145) + xssTail;
  const preview = buildConsentPreview({
    peerLabel: "<script>alert(2)</script>",
    peerOrigin: "http://127.0.0.1:4102",
    requestText: payload,
    actionName: "stage_partner_hold"
  });
  assert.equal(preview.wasSilentlyTruncated, true);
  assert.ok(preview.legacyHiddenText.includes(xssTail));
  assert.equal(preview.fullText, payload);
});

test("Adversarial: 200 KB crafted ReDoS strings finish in <50 ms", () => {
  const crafted = "a".repeat(200_000) + "!";
  const craftedSpaces = "draft ".repeat(35_000) + "x";
  const t0 = performance.now();
  classifyActionRisk({ actionName: crafted, requestText: craftedSpaces });
  evaluateConsentGate({
    callerOrigin: "http://127.0.0.1:4101",
    targetOrigin: "http://127.0.0.1:4102",
    allowedPeers: ["http://127.0.0.1:4102"],
    requestText: craftedSpaces,
    actionName: crafted
  });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 50, "Expected <50 ms, got " + elapsed.toFixed(2) + " ms");
});

test("Adversarial: non-boolean visitorConfirmed cannot bypass irreversible confirmation gate", () => {
  for (const badConfirm of ["true", 1, {}, []]) {
    const res = evaluateConsentGate({
      callerOrigin: "http://127.0.0.1:4101",
      targetOrigin: "http://127.0.0.1:4102",
      allowedPeers: ["http://127.0.0.1:4102"],
      actionName: "commit_partner_dispatch",
      requestText: "Finalize external dispatch ORD-999",
      visitorConfirmed: badConfirm,
      confirmationInput: "CONFIRM IRREVERSIBLE"
    });
    assert.equal(res.decision, "require_explicit_confirmation");
  }
});
