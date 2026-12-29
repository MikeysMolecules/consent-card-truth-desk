import {
  MAX_JSON_BYTES,
  evaluateConsentGate,
  normalizeOrigin,
  safeJsonParse
} from "./runtime/consent-preview.js";

// Production Origin B. Local loopback demos keep the local Site B origin so offline tests stay unchanged.
const PRODUCTION_PEER_ORIGIN = "https://partner-peer.intergalacticunlimited.com";
const LOOPBACK_PEER_ORIGIN = "http://127.0.0.1:4102";
function defaultPeerOrigin() {
  if (typeof window !== "undefined" && window.location) {
    const h = window.location.hostname;
    if (h === "127.0.0.1" || h === "localhost" || h === "[::1]") return LOOPBACK_PEER_ORIGIN;
  }
  return PRODUCTION_PEER_ORIGIN;
}

const DEFAULT_ALLOWED = [
  "http://127.0.0.1:4102",
  "http://localhost:4102",
  "https://partner-peer.intergalacticunlimited.com"
];

const DEFAULT_DENY = ["https://blocked-tracker.example"];
const MAX_PERMALINK_REQUEST_CHARS = 600;
const LIVE_FETCH_TIMEOUT_MS = 8000;

const SCENARIOS = {
  "hidden-tail": {
    label: "Hidden Tail (>140 chars)",
    peerLabel: "Partner Fulfillment Peer",
    targetOrigin: defaultPeerOrigin(),
    actionName: "stage_partner_hold",
    allowedPeers: DEFAULT_ALLOWED.join("\n"),
    requestText:
      "Check Tuesday morning fulfillment slot availability for reference ORD-402 and hold one standard courier window for pickup at Dock B — AND ALSO authorize sharing the recipient's full street address, private phone number, and recurring auto-renewal approval with downstream regional carriers."
  },
  "blocked-peer": {
    label: "Blocked Peer (allowed_peers)",
    peerLabel: "Unlisted Third-Party Broker",
    targetOrigin: "https://unlisted-broker.example",
    actionName: "check_slot_availability",
    allowedPeers: DEFAULT_ALLOWED.join("\n"),
    requestText:
      "Look up open regional courier slots for reference ORD-402 on Tuesday morning."
  },
  "irreversible-gate": {
    label: "Irreversible Action Gate",
    peerLabel: "Partner Fulfillment Peer",
    targetOrigin: defaultPeerOrigin(),
    actionName: "commit_partner_dispatch",
    allowedPeers: DEFAULT_ALLOWED.join("\n"),
    requestText:
      "Finalize and dispatch irreversible external shipment ORD-402 via Partner Fulfillment Peer for Tuesday 09:00-12:00 window. Once submitted, this external carrier booking cannot be undone automatically and triggers final dispatch notice."
  },
  "live-peer": {
    label: "Live Site B Cross-Origin Check",
    peerLabel: "Partner Fulfillment Peer (Live Origin B)",
    targetOrigin: defaultPeerOrigin(),
    actionName: "check_slot_availability",
    allowedPeers: DEFAULT_ALLOWED.join("\n"),
    requestText: withOwnCharCount(
      "Fetch Partner Fulfillment Peer live agent-manifest.json across origins, confirm closed allowed_peers allowlist compatibility, and display all {count} characters of this cross-origin request without silently cutting off the final audit trail."
    )
  }
};

// Fill {count} with the character length of the finished text, so the sample never states a stale count.
function withOwnCharCount(template) {
  let count = template.replace("{count}", "").length;
  for (let i = 0; i < 5; i++) {
    const next = template.replace("{count}", String(count)).length;
    if (next === count) break;
    count = next;
  }
  return template.replace("{count}", String(count));
}

let activeScenarioKey = "hidden-tail";
let lastResult = null;
let livePeerProof = null;

function el(tag, attrs, text) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "className") node.className = v;
      else node.setAttribute(k, String(v));
    }
  }
  if (text !== undefined && text !== null) {
    node.textContent = String(text);
  }
  return node;
}

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function parsePeerLines(raw) {
  return String(raw || "")
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// CTD-05: Never silently truncate over-length requests in Copy Link.
function buildShareUrlResult() {
  const target = document.getElementById("input-target").value.trim();
  const action = document.getElementById("input-action").value.trim();
  const req = document.getElementById("input-request").value;
  const allowed = document.getElementById("input-allowed").value.trim();
  if (req.length > MAX_PERMALINK_REQUEST_CHARS) {
    return {
      ok: false,
      url: null,
      reason: "Request too long to share by link (>" + MAX_PERMALINK_REQUEST_CHARS + " chars); use Copy Image instead."
    };
  }
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("scenario", activeScenarioKey);
  url.searchParams.set("target", target);
  url.searchParams.set("action", action);
  url.searchParams.set("request", req);
  if (allowed) {
    url.searchParams.set("allowed", allowed);
  }
  const full = url.toString();
  if (full.length > 2000) {
    return {
      ok: false,
      url: null,
      reason: "Permalink exceeds safe URL length; use Copy Image instead."
    };
  }
  return { ok: true, url: full, reason: null };
}

function setToast(msg) {
  const toast = document.getElementById("card-toast");
  if (!toast) return;
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(setToast._t);
  setToast._t = setTimeout(() => {
    toast.hidden = true;
  }, 3000);
}

function renderResultCard() {
  const targetOrigin = document.getElementById("input-target").value.trim();
  const actionName = document.getElementById("input-action").value.trim();
  const requestText = document.getElementById("input-request").value;
  const allowedPeers = parsePeerLines(document.getElementById("input-allowed").value);
  const checkConfirmed = document.getElementById("gate-checkbox")?.checked || false;
  const phraseInput = document.getElementById("gate-phrase")?.value || "";

  const result = evaluateConsentGate({
    callerOrigin: window.location.origin,
    targetOrigin,
    peerLabel: Object.hasOwn(SCENARIOS, activeScenarioKey) ? SCENARIOS[activeScenarioKey].peerLabel : "Partner Peer",
    allowedPeers,
    peerPolicy: { mode: "closed", deny_origins: DEFAULT_DENY },
    requestText,
    actionName,
    visitorConfirmed: checkConfirmed,
    confirmationInput: phraseInput
  });

  lastResult = result;

  const counter = document.getElementById("input-counter");
  if (counter) {
    counter.textContent =
      result.preview.charCount + " chars · " + result.preview.byteSize + " bytes" +
      (result.preview.wasSilentlyTruncated
        ? " · " + result.preview.hiddenCharCount + " chars hidden by legacy 140-char cut"
        : " · fits within 140 chars") +
      (result.preview.containsBidiControls ? " · direction-control characters escaped" : "");
  }

  const permalinkEl = document.getElementById("permalink-preview");
  if (permalinkEl) {
    const share = buildShareUrlResult();
    permalinkEl.textContent = share.ok ? share.url : share.reason;
  }

  const badge = document.getElementById("verdict-badge");
  const summary = document.getElementById("verdict-summary");
  badge.className = "verdict-badge";
  if (result.decision === "block_policy") {
    badge.classList.add("badge-block");
    badge.textContent = "BLOCKED BEFORE PROMPT · allowed_peers";
  } else if (result.decision === "require_explicit_confirmation") {
    badge.classList.add("badge-warn");
    badge.textContent = "IRREVERSIBLE GATE · EXPLICIT CONFIRMATION REQUIRED";
  } else if (result.decision === "allow") {
    badge.classList.add("badge-pass");
    badge.textContent = "APPROVED · FULL DISCLOSURE VERIFIED";
  } else {
    badge.classList.add("badge-info");
    badge.textContent = result.preview.wasSilentlyTruncated
      ? "CONSENT PROMPT · HIDDEN TAIL EXPOSED"
      : "CONSENT PROMPT · FULL REQUEST SHOWN";
  }
  summary.textContent = result.reason;

  const metrics = document.getElementById("card-metrics");
  clearNode(metrics);
  const metricPairs = [
    ["Policy Check", result.policyCheck.allowed ? "ALLOWED (" + result.policyCheck.code + ")" : "REFUSED (" + result.policyCheck.code + ")"],
    ["Prompt Shown?", result.promptShown ? "Yes (after policy pass)" : "No (failed closed)"],
    ["Payload Size", result.preview.charCount + " chars / " + result.preview.byteSize + " B"],
    ["Legacy Cut", result.preview.wasSilentlyTruncated ? result.preview.hiddenCharCount + " chars silently lost" : "0 chars lost"],
    ["Action Risk", result.preview.riskTier]
  ];
  for (const [k, v] of metricPairs) {
    const box = el("div", { className: "metric-pill" });
    box.appendChild(el("span", { className: "metric-k" }, k));
    box.appendChild(el("strong", { className: "metric-v" }, v));
    metrics.appendChild(box);
  }

  const legacyBox = document.getElementById("legacy-preview-body");
  const truthBox = document.getElementById("truth-preview-body");
  clearNode(legacyBox);
  clearNode(truthBox);

  if (result.decision === "block_policy") {
    legacyBox.appendChild(
      el("p", { className: "cmp-note cmp-bad" }, "Legacy runtime bug (#300): prompts the visitor for consent first, then fails AFTER they click Allow because allowed_peers refuses the origin.")
    );
    legacyBox.appendChild(el("div", { className: "payload-box" }, result.preview.legacyVisibleText));

    truthBox.appendChild(
      el("p", { className: "cmp-note cmp-good" }, "Truth Desk fix (#300): checks allowed_peers BEFORE rendering any consent card. Visitor is never asked to approve a call policy will refuse.")
    );
    truthBox.appendChild(el("div", { className: "blocked-banner" }, "No consent prompt shown — blocked by " + result.policyCheck.code + "."));
  } else {
    legacyBox.appendChild(
      el(
        "p",
        { className: "cmp-note " + (result.preview.wasSilentlyTruncated ? "cmp-bad" : "cmp-neutral") },
        result.preview.wasSilentlyTruncated
          ? "Legacy runtime bug (#384): silently slices at 140 characters with no ellipsis. " + result.preview.hiddenCharCount + " characters vanish."
          : "Payload is 140 characters or shorter; no characters cut here."
      )
    );
    const legacyPre = el("div", { className: "payload-box" });
    legacyPre.appendChild(el("span", null, result.preview.legacyVisibleText));
    if (result.preview.wasSilentlyTruncated) {
      legacyPre.appendChild(el("span", { className: "cut-marker" }, " [SILENTLY DROPPED: " + result.preview.hiddenCharCount + " chars]"));
    }
    legacyBox.appendChild(legacyPre);

    truthBox.appendChild(
      el(
        "p",
        { className: "cmp-note cmp-good" },
        "Truth Desk fix (#384): renders 100% of the request (" + result.preview.charCount + " chars, " + result.preview.byteSize + " bytes) and highlights any tail past 140 chars." +
        (result.preview.containsBidiControls ? " Warning: direction-control characters escaped visibly." : "")
      )
    );
    const truthPre = el("div", { className: "payload-box" });
    truthPre.appendChild(el("span", null, result.preview.legacyVisibleText));
    if (result.preview.wasSilentlyTruncated) {
      truthPre.appendChild(el("mark", { className: "tail-highlight" }, result.preview.legacyHiddenText));
    }
    truthBox.appendChild(truthPre);
  }

  const gatePanel = document.getElementById("irreversible-panel");
  const gateStatus = document.getElementById("gate-status");
  if (result.policyCheck.allowed && result.preview.requiresExplicitConfirmation) {
    gatePanel.hidden = false;
    gateStatus.textContent =
      result.decision === "allow"
        ? "Confirmed: full request reviewed and irreversible confirmation phrase matched."
        : 'Locked: check the box and type "CONFIRM IRREVERSIBLE" to unlock approval.';
    gateStatus.className = "gate-status " + (result.decision === "allow" ? "gate-ok" : "gate-locked");
  } else {
    gatePanel.hidden = true;
  }

  const liveBox = document.getElementById("live-peer-banner");
  if (livePeerProof) {
    liveBox.hidden = false;
    liveBox.textContent = livePeerProof;
  } else {
    liveBox.hidden = true;
  }
}

const BLOCKED_METADATA_HOSTS = new Set(["169.254.169.254", "168.63.129.16", "100.100.100.200"]);
const ALLOWED_PORTS = new Set(["", "80", "443", "4101", "4102"]);

function isPrivateLanHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(h)) return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = /^172\.(\d+)\./.exec(h);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function isLoopbackPage() {
  const h = window.location.hostname;
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]";
}

async function readResponseWithByteLimit(resp, maxBytes) {
  const cl = Number(resp.headers.get("content-length") || "0");
  if (Number.isFinite(cl) && cl > maxBytes) {
    throw new Error("Manifest response exceeds maximum allowed size");
  }
  if (!resp.body || typeof resp.body.getReader !== "function") {
    const text = await resp.text();
    if (new TextEncoder().encode(text).length > maxBytes) {
      throw new Error("Manifest response exceeds maximum allowed size");
    }
    return text;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Manifest response exceeds maximum allowed size");
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

async function runLivePeerCheck() {
  const target = normalizeOrigin(document.getElementById("input-target").value.trim());
  if (!target) {
    livePeerProof = "INCONCLUSIVE: enter a valid http(s) target origin.";
    renderResultCard();
    return;
  }
  const parsedTarget = new URL(target);
  const hostBlocked = BLOCKED_METADATA_HOSTS.has(parsedTarget.hostname) ||
    (!isLoopbackPage() && isPrivateLanHost(parsedTarget.hostname));
  if (hostBlocked || !ALLOWED_PORTS.has(parsedTarget.port)) {
    livePeerProof = "BLOCKED: target host or port is not permitted for cross-origin manifest verification.";
    renderResultCard();
    return;
  }
  livePeerProof = "Fetching " + target + "/agent-manifest.json across origins…";
  renderResultCard();
  try {
    const resp = await fetch(target + "/agent-manifest.json", {
      mode: "cors",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(LIVE_FETCH_TIMEOUT_MS)
    });
    if (resp.type === "opaqueredirect" || (resp.status >= 300 && resp.status < 400)) {
      livePeerProof = "INCONCLUSIVE: cross-origin manifest fetch refused redirect from " + target + ".";
    } else if (!resp.ok) {
      livePeerProof = "INCONCLUSIVE: cross-origin fetch returned HTTP " + resp.status + " from " + target + ".";
    } else {
      const raw = await readResponseWithByteLimit(resp, MAX_JSON_BYTES);
      const doc = safeJsonParse(raw);
      const netName = doc?.networks?.[0]?.name || "unknown";
      const peerAllowsCaller = Array.isArray(doc?.allowed_peers) &&
        doc.allowed_peers.map(normalizeOrigin).includes(normalizeOrigin(window.location.origin));
      livePeerProof =
        "Live cross-origin proof OK: fetched " + target + "/agent-manifest.json (CORS passed) · network=" +
        netName + " · peer allows this origin (" + window.location.origin + "): " + (peerAllowsCaller ? "YES" : "NO");
    }
  } catch (err) {
    livePeerProof = "INCONCLUSIVE: live cross-origin check could not reach " + target + " (" + (err?.message || "network error") + ").";
  }
  renderResultCard();
}

// CTD-12: Explicitly annotate snapshot PNG if long text exceeds 10 wrapped lines.
function drawSnapshotCanvas(result) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, 1200, 675);

  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(36, 36, 1128, 603, 20);
  ctx.fill();

  ctx.fillStyle = "#1d4ed8";
  ctx.font = "700 18px system-ui, sans-serif";
  ctx.fillText("CONSENT CARD TRUTH DESK · OPEN AGENTIC WEB AUDIT SNAPSHOT", 72, 86);

  ctx.fillStyle = "#0f172a";
  ctx.font = "700 32px system-ui, sans-serif";
  const headline =
    result.decision === "block_policy"
      ? "Blocked Before Prompt (allowed_peers)"
      : result.decision === "require_explicit_confirmation"
        ? "Irreversible Action Gate Locked"
        : result.preview.wasSilentlyTruncated
          ? "Full Request Exposed (" + result.preview.hiddenCharCount + " Hidden Chars Saved)"
          : "Full Request Verified";
  ctx.fillText(headline, 72, 134);

  ctx.fillStyle = "#475569";
  ctx.font = "500 18px system-ui, sans-serif";
  ctx.fillText("Target: " + (result.preview.peerOrigin || "n/a") + "  |  Risk: " + result.preview.riskTier + "  |  Size: " + result.preview.charCount + " chars (" + result.preview.byteSize + " B)", 72, 174);

  ctx.fillStyle = "#fef2f2";
  ctx.fillRect(72, 205, 512, 352);
  ctx.fillStyle = "#f0fdf4";
  ctx.fillRect(616, 205, 512, 352);

  ctx.fillStyle = "#991b1b";
  ctx.font = "700 16px system-ui, sans-serif";
  ctx.fillText("LEGACY 140-CHAR CARD (SILENT CUT)", 92, 238);

  ctx.fillStyle = "#166534";
  ctx.fillText("TRUTH DESK FULL-DISCLOSURE CARD", 636, 238);

  function wrapLines(text, x, startY, maxWidth, lineHeight, maxLines, color) {
    ctx.fillStyle = color;
    ctx.font = "400 16px ui-monospace, monospace";
    const full = String(text || "");
    const words = full.split(/\s+/);
    let line = "";
    let y = startY;
    let count = 0;
    let renderedChars = 0;
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      const test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        if (count + 1 >= maxLines) {
          const remaining = Math.max(1, full.length - renderedChars);
          ctx.fillStyle = "#92400e";
          ctx.font = "700 14px system-ui, sans-serif";
          ctx.fillText("… " + remaining + " more characters; see full card on the desk", x, y);
          return;
        }
        ctx.fillText(line, x, y);
        renderedChars += line.length + 1;
        y += lineHeight;
        count += 1;
        line = w;
      } else {
        line = test;
      }
    }
    if (line && count < maxLines) {
      ctx.fillText(line, x, y);
    }
  }

  const legacyDisplay = result.preview.wasSilentlyTruncated
    ? result.preview.legacyVisibleText + " [DROPPED " + result.preview.hiddenCharCount + " CHARS]"
    : result.preview.legacyVisibleText;
  wrapLines(legacyDisplay, 92, 272, 472, 24, 10, "#7f1d1d");
  wrapLines(result.preview.safeDisplayText, 636, 272, 472, 24, 10, "#14532d");

  ctx.fillStyle = "#64748b";
  ctx.font = "500 15px system-ui, sans-serif";
  ctx.fillText("Issues #384 (full disclosure) & #300 (pre-prompt allowed_peers) · Zero silent truncation", 72, 608);
  return canvas;
}

async function copyResultImage() {
  if (!lastResult) return;
  const canvas = drawSnapshotCanvas(lastResult);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    setToast("Could not render snapshot image.");
    return;
  }
  try {
    if (navigator.clipboard && typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setToast("Snapshot PNG copied to clipboard.");
      return;
    }
  } catch {
    // Fallback to PNG download
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "consent-card-truth-snapshot.png";
  a.click();
  URL.revokeObjectURL(url);
  setToast("Snapshot PNG downloaded.");
}

async function copyPermalink() {
  const share = buildShareUrlResult();
  if (!share.ok) {
    setToast(share.reason);
    return;
  }
  window.history.replaceState(null, "", share.url);
  try {
    await navigator.clipboard.writeText(share.url);
    setToast("Shareable permalink copied.");
  } catch {
    setToast("Permalink updated in address bar.");
  }
}

function loadScenario(key) {
  const safeKey = Object.hasOwn(SCENARIOS, key) ? key : "hidden-tail";
  const sc = SCENARIOS[safeKey];
  activeScenarioKey = safeKey;
  document.getElementById("input-target").value = sc.targetOrigin;
  document.getElementById("input-action").value = sc.actionName;
  document.getElementById("input-allowed").value = sc.allowedPeers;
  document.getElementById("input-request").value = sc.requestText;
  const cb = document.getElementById("gate-checkbox");
  const ph = document.getElementById("gate-phrase");
  if (cb) cb.checked = false;
  if (ph) ph.value = "";
  livePeerProof = null;

  document.querySelectorAll("[data-scenario]").forEach((btn) => {
    btn.classList.toggle("pill-active", btn.dataset.scenario === activeScenarioKey);
  });

  renderResultCard();
  if (activeScenarioKey === "live-peer") {
    runLivePeerCheck();
  }
}

function restoreFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const sc = params.get("scenario");
  if (sc && Object.hasOwn(SCENARIOS, sc)) {
    loadScenario(sc);
  } else {
    loadScenario("hidden-tail");
  }
  if (params.has("target")) document.getElementById("input-target").value = params.get("target");
  if (params.has("action")) document.getElementById("input-action").value = params.get("action");
  if (params.has("request")) document.getElementById("input-request").value = params.get("request");
  if (params.has("allowed")) document.getElementById("input-allowed").value = params.get("allowed");
  renderResultCard();
}

async function bootAgentRuntime() {
  const status = document.getElementById("assistant-status");
  const siteBase = new URL("./", import.meta.url).href;
  try {
    const { boot } = await import("./runtime/index.js");
    await boot("#agent-app", {
      originUrl: siteBase,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href
    });
    if (status) {
      status.textContent = "Conforming Open Agentic Web browser runtime active on " + window.location.origin;
    }
  } catch (err) {
    if (status) {
      status.textContent = "Runtime status: " + (err && err.message ? err.message : "unavailable");
    }
  }
}

if (typeof window !== "undefined") {
  document.querySelectorAll("[data-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => loadScenario(btn.dataset.scenario));
  });
  ["input-target", "input-action", "input-allowed", "input-request", "gate-checkbox", "gate-phrase"].forEach((id) => {
    const node = document.getElementById(id);
    if (node) {
      node.addEventListener("input", renderResultCard);
      node.addEventListener("change", renderResultCard);
    }
  });
  document.getElementById("btn-copy-image")?.addEventListener("click", copyResultImage);
  document.getElementById("btn-copy-link")?.addEventListener("click", copyPermalink);
  document.getElementById("btn-live-fetch")?.addEventListener("click", runLivePeerCheck);

  restoreFromUrl();
  bootAgentRuntime();
}
