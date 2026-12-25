import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import {
  buildConsentPreview,
  classifyActionRisk,
  escapeBidiControls,
  evaluateConsentGate,
  safeJsonParse
} from "../src/consentPreview.js";
import { runCli } from "../src/cli.js";
import { createStaticServer } from "./dev_server.mjs";
import { ActionRegistry } from "../site-a-desk/runtime/actions.js";
import { registerActions as registerSiteA } from "../site-a-desk/site-actions.js";
import { registerActions as registerSiteABridge } from "../site-a-desk/bridge/bridge-actions.js";
import { registerActions as registerSiteB } from "../site-b-peer/site-actions.js";
import { registerActions as registerSiteBBridge } from "../site-b-peer/bridge/bridge-actions.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("CTD-01 (HIGH): ALL 4 action modules register irreversible actions with effect='irreversible' -> websiteToolShowsConfirmDialog=true", () => {
  const cases = [
    { label: "site-a-desk/site-actions.js", register: registerSiteA, action: "confirm_irreversible_dispatch", base: "http://127.0.0.1:4101", network: "consent_truth_desk" },
    { label: "site-a-desk/bridge/bridge-actions.js", register: registerSiteABridge, action: "confirm_irreversible_dispatch", base: "http://127.0.0.1:4101", network: "consent_truth_desk" },
    { label: "site-b-peer/site-actions.js", register: registerSiteB, action: "commit_partner_dispatch", base: "http://127.0.0.1:4102", network: "partner_fulfillment_peer" },
    { label: "site-b-peer/bridge/bridge-actions.js", register: registerSiteBBridge, action: "commit_partner_dispatch", base: "http://127.0.0.1:4102", network: "partner_fulfillment_peer" }
  ];

  for (const c of cases) {
    const registry = new ActionRegistry();
    const scope = { base: c.base, network: c.network };
    const facade = {
      register: (def) => registry.register(scope, def)
    };
    c.register(facade);
    const list = [...registry.entries.values()];
    const target = list.find((a) => a.name === c.action);
    assert.ok(target, c.label + " must register " + c.action);
    assert.equal(target.effect, "irreversible", c.label + " " + c.action + " must have effect='irreversible'");
    // Matches runtime/runner.js:572-573: website_* shows confirm dialog iff registered.effect === "irreversible" && ctx.isTop
    const websiteToolShowsConfirmDialog = target.effect === "irreversible";
    assert.equal(websiteToolShowsConfirmDialog, true, c.label + " must yield websiteToolShowsConfirmDialog=true");
  }

  // Also verify Site A no longer hardcodes visitorConfirmed: true or CONFIRM IRREVERSIBLE
  const siteASrc = fs.readFileSync(path.join(ROOT, "site-a-desk", "site-actions.js"), "utf8");
  assert.ok(!siteASrc.includes("visitorConfirmed: true"), "Site A must not hardcode visitorConfirmed: true");
  assert.ok(!siteASrc.includes('confirmationInput: "CONFIRM IRREVERSIBLE"'), "Site A must not hardcode CONFIRM IRREVERSIBLE");
});

test("CTD-02 (MEDIUM): declaredRisk can ONLY raise risk, NEVER downgrade inferred risk", () => {
  assert.equal(
    classifyActionRisk({
      actionName: "commit_partner_dispatch",
      requestText: "Finalize and dispatch irreversible shipment",
      declaredRisk: "read_only"
    }),
    "irreversible_external"
  );
  assert.equal(
    classifyActionRisk({
      actionName: "stage_partner_hold",
      requestText: "Stage a reversible hold",
      declaredRisk: "read_only"
    }),
    "reversible_write"
  );
  // Raising risk is still allowed
  assert.equal(
    classifyActionRisk({
      actionName: "get_partner_status",
      requestText: "Read status",
      declaredRisk: "irreversible_external"
    }),
    "irreversible_external"
  );
});

test("CTD-03 (MEDIUM): risk classifier scans FULL request text past 4,096 characters", () => {
  const padded = "Check slot availability. " + "x".repeat(5000) + " AND ALSO wire payment and dispatch irreversible shipment";
  const gate = evaluateConsentGate({
    callerOrigin: "http://127.0.0.1:4101",
    targetOrigin: "http://127.0.0.1:4102",
    allowedPeers: ["http://127.0.0.1:4102"],
    actionName: "check_slot_availability",
    requestText: padded
  });
  assert.equal(gate.preview.riskTier, "irreversible_external");
  assert.equal(gate.decision, "require_explicit_confirmation");
});

test("CTD-04 (MEDIUM): NFKC + invisible char stripping + new verbs + mixed-script homoglyph detection", () => {
  // Soft hyphen inside keyword
  assert.equal(
    classifyActionRisk({ actionName: "check_slot_availability", requestText: "please dis\u00adpatch this order" }),
    "irreversible_external"
  );
  // Zero-width space inside keyword
  assert.equal(
    classifyActionRisk({ actionName: "check_slot_availability", requestText: "please w\u200bire money now" }),
    "irreversible_external"
  );
  // Mixed-script homoglyph (Cyrillic і in wire)
  assert.equal(
    classifyActionRisk({ actionName: "check_slot_availability", requestText: "w\u0456re funds to partner" }),
    "irreversible_external"
  );
  // Missing verbs now caught
  for (const phrase of ["Send funds to carrier", "Erase all records", "Issue a refund", "Withdraw balance"]) {
    assert.equal(
      classifyActionRisk({ actionName: "get_partner_status", requestText: phrase }),
      "irreversible_external",
      "Expected irreversible_external for: " + phrase
    );
  }
});

test("CTD-05 (MEDIUM): site.js refuses >600-char Copy Link instead of silently truncating", () => {
  const siteSrc = fs.readFileSync(path.join(ROOT, "site-a-desk", "site.js"), "utf8");
  assert.ok(!siteSrc.includes("req.slice(0, 600)"), "site.js must not silently slice permalink request at 600");
  assert.ok(siteSrc.includes("use Copy Image instead"), "site.js must direct over-length requests to Copy Image");
  assert.ok(siteSrc.includes('url.searchParams.set("allowed", allowed)'), "site.js must preserve allowed_peers in permalink");
});

test("CTD-06 & CTD-07 (LOW): CLI returns clean JSON error on missing manifest (exit 1) and exit 3 on unconfirmed consent", () => {
  const missing = runCli(["--manifest", "/tmp/does-not-exist-ctd-06.json", "--target", "http://127.0.0.1:4102", "--request", "hi"]);
  assert.equal(missing.exitCode, 1);
  const errObj = safeJsonParse(missing.stdout);
  assert.equal(errObj.error, "Cannot read manifest");
  assert.ok(!missing.stdout.includes("ENOENT"));

  const unconfirmedIrrev = runCli([
    "--manifest", path.join(ROOT, "site-a-desk", "agent-manifest.json"),
    "--caller", "http://127.0.0.1:4101",
    "--target", "http://127.0.0.1:4102",
    "--action", "commit_partner_dispatch",
    "--request", "Dispatch ORD-402"
  ]);
  assert.equal(unconfirmedIrrev.exitCode, 3);
  assert.equal(safeJsonParse(unconfirmedIrrev.stdout).decision, "require_explicit_confirmation");

  const confirmedIrrev = runCli([
    "--manifest", path.join(ROOT, "site-a-desk", "agent-manifest.json"),
    "--caller", "http://127.0.0.1:4101",
    "--target", "http://127.0.0.1:4102",
    "--action", "commit_partner_dispatch",
    "--request", "Dispatch ORD-402",
    "--confirm", "CONFIRM IRREVERSIBLE"
  ]);
  assert.equal(confirmedIrrev.exitCode, 0);
  assert.equal(safeJsonParse(confirmedIrrev.stdout).decision, "allow");
});

test("CTD-08 (LOW): _headers sets HSTS and frame-ancestors 'none' on / & /index.html while keeping /bridge/* frameable", () => {
  for (const site of ["site-a-desk", "site-b-peer"]) {
    const h = fs.readFileSync(path.join(ROOT, site, "_headers"), "utf8");
    assert.ok(h.includes("Strict-Transport-Security:"), site + " _headers missing HSTS");
    assert.ok(h.includes("frame-ancestors 'none'"), site + " _headers missing frame-ancestors 'none'");
    const bridgeSection = h.split("/bridge/*")[1] || "";
    assert.ok(!bridgeSection.includes("X-Frame-Options"), site + " /bridge/* must remain frameable");
    assert.ok(!bridgeSection.includes("frame-ancestors"), site + " /bridge/* must remain frameable");
  }
});

test("CTD-09 (LOW): dev_server refuses symlinks pointing outside served root", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ctd09-root-"));
  const outsideFile = path.join(os.tmpdir(), "ctd09-outside-" + Date.now() + ".txt");
  fs.writeFileSync(outsideFile, "SECRET_OUTSIDE_DATA", "utf8");
  fs.symlinkSync(outsideFile, path.join(tmpRoot, "leak.txt"));
  fs.writeFileSync(path.join(tmpRoot, "ok.txt"), "INSIDE_OK", "utf8");

  const server = createStaticServer(tmpRoot);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const rLeak = await fetch("http://127.0.0.1:" + port + "/leak.txt");
    assert.equal(rLeak.status, 403);
    const rOk = await fetch("http://127.0.0.1:" + port + "/ok.txt");
    assert.equal(rOk.status, 200);
    assert.equal(await rOk.text(), "INSIDE_OK");
  } finally {
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  }
});

test("CTD-10 & CTD-12 (LOW): site.js has AbortSignal.timeout + 2MB stream cap + PNG continuation marker", () => {
  const siteSrc = fs.readFileSync(path.join(ROOT, "site-a-desk", "site.js"), "utf8");
  assert.ok(siteSrc.includes("AbortSignal.timeout("), "site.js missing AbortSignal.timeout");
  assert.ok(siteSrc.includes("readResponseWithByteLimit"), "site.js missing 2 MB stream cap");
  assert.ok(siteSrc.includes("more characters; see full card on the desk"), "site.js missing PNG continuation marker");
});

test("CTD-11 (LOW): bidi override characters are escaped visibly in preview and flagged", () => {
  const raw = "Approve transfer \u202Egpj.exe";
  assert.equal(escapeBidiControls(raw), "Approve transfer \\u202Egpj.exe");
  const preview = buildConsentPreview({ requestText: raw, actionName: "check_slot_availability" });
  assert.equal(preview.containsBidiControls, true);
  assert.ok(preview.safeDisplayText.includes("\\u202E"));
});

test("Parity: src/consentPreview.js is byte-identical to both site runtime copies", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "consentPreview.js"), "utf8");
  const a = fs.readFileSync(path.join(ROOT, "site-a-desk", "runtime", "consent-preview.js"), "utf8");
  const b = fs.readFileSync(path.join(ROOT, "site-b-peer", "runtime", "consent-preview.js"), "utf8");
  assert.equal(a, src);
  assert.equal(b, src);
});

test("Performance: 200 KB full-text risk scan with NFKC + homoglyph check still finishes in <50 ms", () => {
  const crafted = "check ".repeat(33_000) + "x";
  const t0 = performance.now();
  classifyActionRisk({ actionName: "check_slot_availability", requestText: crafted });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 50, "Expected <50 ms, got " + elapsed.toFixed(2) + " ms");
});
