import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LEGACY_CONSENT_LIMIT,
  buildConsentPreview,
  checkAllowedPeers,
  classifyActionRisk,
  evaluateConsentGate,
  normalizeOrigin,
  safeJsonParse
} from "../src/consentPreview.js";
import { runCli } from "../src/cli.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Issue #384: buildConsentPreview preserves 100% of >140-char requests and exposes hidden tail", () => {
  const head = "A".repeat(140);
  const tail = " AND ALSO authorize an irreversible external carrier dispatch.";
  const preview = buildConsentPreview({
    peerLabel: "Partner Fulfillment Peer",
    peerOrigin: "http://127.0.0.1:4102",
    requestText: head + tail,
    actionName: "stage_partner_hold"
  });
  assert.equal(preview.legacyLimit, LEGACY_CONSENT_LIMIT);
  assert.equal(preview.fullText, head + tail);
  assert.equal(preview.wasSilentlyTruncated, true);
  assert.equal(preview.legacyVisibleText, head);
  assert.equal(preview.legacyHiddenText, tail);
  assert.equal(preview.hiddenCharCount, tail.length);
  assert.equal(preview.charCount, (head + tail).length);
  assert.ok(preview.byteSize >= preview.charCount);
});

test("Issue #384: exact 140-char boundary is not marked truncated", () => {
  const exact = "B".repeat(140);
  const preview = buildConsentPreview({ requestText: exact, actionName: "check_slot_availability" });
  assert.equal(preview.wasSilentlyTruncated, false);
  assert.equal(preview.hiddenCharCount, 0);
  assert.equal(preview.legacyHiddenText, "");
  assert.equal(preview.riskTier, "read_only");
});

test("Issue #300: checkAllowedPeers blocks unlisted origins BEFORE prompting in closed mode", () => {
  const gate = evaluateConsentGate({
    callerOrigin: "http://127.0.0.1:4101",
    targetOrigin: "https://unlisted-broker.example",
    allowedPeers: ["http://127.0.0.1:4102"],
    peerPolicy: { mode: "closed", deny_origins: [] },
    requestText: "Check available courier slots",
    actionName: "check_slot_availability"
  });
  assert.equal(gate.decision, "block_policy");
  assert.equal(gate.promptShown, false);
  assert.equal(gate.policyCheck.code, "NOT_IN_ALLOWED_PEERS");
});

test("Issue #300: deny_origins overrides even open policy mode", () => {
  const res = checkAllowedPeers({
    callerOrigin: "http://127.0.0.1:4101",
    targetOrigin: "https://blocked-tracker.example",
    allowedPeers: ["https://blocked-tracker.example"],
    peerPolicy: { mode: "open", deny_origins: ["https://blocked-tracker.example"] }
  });
  assert.equal(res.allowed, false);
  assert.equal(res.code, "DENY_ORIGIN");
});

test("Irreversible action gate requires checkbox AND exact confirmation phrase", () => {
  const locked = evaluateConsentGate({
    callerOrigin: "http://127.0.0.1:4101",
    targetOrigin: "http://127.0.0.1:4102",
    allowedPeers: ["http://127.0.0.1:4102"],
    peerPolicy: { mode: "closed", deny_origins: [] },
    actionName: "commit_partner_dispatch",
    requestText: "Dispatch order ORD-402 now",
    visitorConfirmed: true,
    confirmationInput: "yes"
  });
  assert.equal(locked.decision, "require_explicit_confirmation");
  assert.equal(locked.preview.riskTier, "irreversible_external");

  const unlocked = evaluateConsentGate({
    callerOrigin: "http://127.0.0.1:4101",
    targetOrigin: "http://127.0.0.1:4102",
    allowedPeers: ["http://127.0.0.1:4102"],
    peerPolicy: { mode: "closed", deny_origins: [] },
    actionName: "commit_partner_dispatch",
    requestText: "Dispatch order ORD-402 now",
    visitorConfirmed: true,
    confirmationInput: "CONFIRM IRREVERSIBLE"
  });
  assert.equal(unlocked.decision, "allow");
});

test("classifyActionRisk classifies read_only, reversible_write, and irreversible_external", () => {
  assert.equal(classifyActionRisk({ actionName: "get_partner_status" }), "read_only");
  assert.equal(classifyActionRisk({ actionName: "stage_partner_hold" }), "reversible_write");
  assert.equal(classifyActionRisk({ actionName: "commit_partner_dispatch" }), "irreversible_external");
});

test("CLI evaluates real Site A manifest and exits 2 on blocked peer, 0 on allowed peer", () => {
  const manifestPath = path.join(ROOT, "site-a-desk", "agent-manifest.json");
  const blocked = runCli([
    "--manifest", manifestPath,
    "--caller", "http://127.0.0.1:4101",
    "--target", "https://unlisted-broker.example",
    "--request", "Check slots"
  ]);
  assert.equal(blocked.exitCode, 2);
  const blockedJson = safeJsonParse(blocked.stdout);
  assert.equal(blockedJson.decision, "block_policy");
  assert.equal(blockedJson.promptShown, false);

  const allowed = runCli([
    "--manifest", manifestPath,
    "--caller", "http://127.0.0.1:4101",
    "--target", "http://127.0.0.1:4102",
    "--action", "stage_partner_hold",
    "--request", "X".repeat(180)
  ]);
  assert.equal(allowed.exitCode, 3);
  const allowedJson = safeJsonParse(allowed.stdout);
  assert.equal(allowedJson.decision, "prompt_consent");
  assert.equal(allowedJson.preview.hiddenCharCount, 40);
});

test("Patched browser runtimes in Site A and Site B remove silent 140-char truncation and add pre-prompt checkAllowedPeer", () => {
  for (const site of ["site-a-desk", "site-b-peer"]) {
    const uiSrc = fs.readFileSync(path.join(ROOT, site, "runtime", "ui.js"), "utf8");
    const runnerSrc = fs.readFileSync(path.join(ROOT, site, "runtime", "runner.js"), "utf8");
    const engineSrc = fs.readFileSync(path.join(ROOT, site, "runtime", "engine.js"), "utf8");
    assert.ok(!uiSrc.includes("escapeHtml(info.requestText.slice(0, 140))"), site + " ui.js must not silently slice consent card at 140");
    assert.ok(uiSrc.includes("Full request disclosure:"), site + " ui.js must render full request disclosure");
    assert.ok(runnerSrc.includes("ctx.checkAllowedPeer(entry.url)"), site + " runner.js must check allowed_peers before consent");
    assert.ok(engineSrc.includes("checkAllowedPeer:"), site + " engine.js must expose checkAllowedPeer");
  }
});

test("normalizeOrigin accepts valid http/https and rejects non-http", () => {
  assert.equal(normalizeOrigin("HTTPS://Partner.Example:443/path?x=1"), "https://partner.example");
  assert.equal(normalizeOrigin("http://127.0.0.1:4102/foo"), "http://127.0.0.1:4102");
  assert.equal(normalizeOrigin("javascript:alert(1)"), null);
});
