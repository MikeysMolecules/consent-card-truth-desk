// Reusable, zero-dependency Open Agentic Web Consent Preview & Policy Gate module.
// Works identically in modern browsers (ESM) and Node.js 20+.
// Solves Open Agentic Web issues #384 (silent 140-char truncation) and #300
// (prompting visitors for consent before checking allowed_peers), plus adds
// an explicit irreversible-action confirmation gate.

export const LEGACY_CONSENT_LIMIT = 140;
export const MAX_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_JSON_DEPTH = 64;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Invisible, zero-width, soft-hyphen, and bidi control characters (CTD-04 / CTD-11).
const INVISIBLE_RE = /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const BIDI_CONTROL_RE = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// Mixed-script homoglyph detection (Latin mixed with Cyrillic or Greek, CTD-04).
const HAS_LATIN_RE = /\p{Script=Latin}/u;
const HAS_CYRILLIC_OR_GREEK_RE = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

// Strictly linear-time keyword patterns (no nested quantifiers, no catastrophic backtracking).
const IRREVERSIBLE_RE = /\b(?:book|booking|charge|pay|payment|purchase|buy|order|dispatch|transfer|wire|delete|remove|cancel|terminate|revoke|publish|broadcast|submit_final|commit|finalize|send_email|execute_order|erase|refund|withdraw|send\s+funds|send\s+money|transfer\s+funds)\b/i;
const REVERSIBLE_WRITE_RE = /\b(?:draft|stage|hold|fill|update|edit|save|reserve_hold|prefill|queue|prepare|create_draft|propose)\b/i;
const READ_ONLY_RE = /\b(?:get|read|list|search|lookup|look_up|inspect|check|verify|quote|estimate|status|describe|fetch|view|audit|preview)\b/i;

const RISK_ORDER = Object.freeze({
  read_only: 0,
  reversible_write: 1,
  irreversible_external: 2,
});

function sanitizeValue(value, depth) {
  if (depth > MAX_JSON_DEPTH) {
    throw new Error("JSON nesting depth limit exceeded");
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i += 1) {
      out[i] = sanitizeValue(value[i], depth + 1);
    }
    return out;
  }
  const clean = Object.create(null);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (FORBIDDEN_KEYS.has(k)) {
      continue;
    }
    clean[k] = sanitizeValue(value[k], depth + 1);
  }
  return clean;
}

export function safeJsonParse(raw, maxBytes = MAX_JSON_BYTES) {
  if (typeof raw !== "string") {
    throw new Error("Malformed JSON");
  }
  const byteLength = new TextEncoder().encode(raw).length;
  if (byteLength > maxBytes) {
    throw new Error("Payload exceeds maximum allowed size");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Malformed JSON");
  }
  return sanitizeValue(parsed, 0);
}

export function normalizeOrigin(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.includes("*") || /\s/.test(trimmed)) return null;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  if (url.username || url.password) {
    return null;
  }
  if (!url.hostname) {
    return null;
  }
  return url.origin.toLowerCase();
}

export function escapeBidiControls(text) {
  const s = typeof text === "string" ? text : String(text ?? "");
  return s.replace(BIDI_CONTROL_RE, (ch) => {
    const hex = ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0");
    return "\\u" + hex;
  });
}

function normalizeForRiskScan(raw) {
  if (typeof raw !== "string" || !raw) return "";
  return raw.normalize("NFKC").replace(INVISIBLE_RE, "");
}

function hasMixedScriptHomoglyph(text) {
  if (!text) return false;
  return HAS_LATIN_RE.test(text) && HAS_CYRILLIC_OR_GREEK_RE.test(text);
}

export function checkAllowedPeers({
  callerOrigin,
  targetOrigin,
  allowedPeers = [],
  peerPolicy = null,
}) {
  const normCaller = normalizeOrigin(callerOrigin);
  const normTarget = normalizeOrigin(targetOrigin);

  if (!normTarget) {
    return {
      allowed: false,
      code: "INVALID_TARGET_ORIGIN",
      reason: "Target origin is invalid or uses a disallowed scheme. Refusing before prompting.",
      callerOrigin: normCaller,
      targetOrigin: null,
      matchedRule: null,
    };
  }

  if (normCaller && normCaller === normTarget) {
    return {
      allowed: true,
      code: "SAME_ORIGIN",
      reason: "Same-origin request does not cross a third-party trust boundary.",
      callerOrigin: normCaller,
      targetOrigin: normTarget,
      matchedRule: "same-origin",
    };
  }

  const mode =
    peerPolicy && typeof peerPolicy.mode === "string"
      ? peerPolicy.mode.trim().toLowerCase()
      : "closed";

  const denyList = Array.isArray(peerPolicy?.deny_origins)
    ? peerPolicy.deny_origins.map(normalizeOrigin).filter(Boolean)
    : [];

  if (denyList.includes(normTarget)) {
    return {
      allowed: false,
      code: "DENY_ORIGIN",
      reason: `Target origin ${normTarget} is explicitly blocked by peer_policy.deny_origins. Refusing before prompting.`,
      callerOrigin: normCaller,
      targetOrigin: normTarget,
      matchedRule: "deny_origins",
    };
  }

  const allowList = Array.isArray(allowedPeers)
    ? allowedPeers.map(normalizeOrigin).filter(Boolean)
    : [];

  if (allowList.includes(normTarget)) {
    return {
      allowed: true,
      code: "ALLOWED_PEER",
      reason: `Target origin ${normTarget} is explicitly listed in allowed_peers.`,
      callerOrigin: normCaller,
      targetOrigin: normTarget,
      matchedRule: normTarget,
    };
  }

  if (mode === "open") {
    return {
      allowed: true,
      code: "OPEN_POLICY",
      reason: `peer_policy.mode is open and ${normTarget} is not in deny_origins.`,
      callerOrigin: normCaller,
      targetOrigin: normTarget,
      matchedRule: "open",
    };
  }

  return {
    allowed: false,
    code: "NOT_IN_ALLOWED_PEERS",
    reason: `Target origin ${normTarget} is not in allowed_peers (mode: closed). Refused before showing any consent prompt.`,
    callerOrigin: normCaller,
    targetOrigin: normTarget,
    matchedRule: null,
  };
}

/**
 * Deterministic, linear-time action risk classifier (CTD-02, CTD-03, CTD-04).
 * - Scans FULL request text (no 4096-char blind spot).
 * - NFKC-normalizes and strips invisible / soft-hyphen / bidi override chars.
 * - Flags mixed-script homoglyphs (Latin + Cyrillic/Greek) as irreversible_external.
 * - Treats declaredRisk strictly as a floor (can raise risk, NEVER downgrade).
 */
export function classifyActionRisk({
  actionName = "",
  requestText = "",
  declaredRisk = null,
} = {}) {
  const normAction = normalizeForRiskScan(
    typeof actionName === "string" ? actionName : ""
  ).replace(/[_-]+/g, " ");
  const normText = normalizeForRiskScan(
    typeof requestText === "string" ? requestText : ""
  );

  let inferred;
  if (
    hasMixedScriptHomoglyph(normAction) ||
    hasMixedScriptHomoglyph(normText) ||
    IRREVERSIBLE_RE.test(normAction) ||
    IRREVERSIBLE_RE.test(normText)
  ) {
    inferred = "irreversible_external";
  } else if (REVERSIBLE_WRITE_RE.test(normAction) || REVERSIBLE_WRITE_RE.test(normText)) {
    inferred = "reversible_write";
  } else if (READ_ONLY_RE.test(normAction) || READ_ONLY_RE.test(normText)) {
    inferred = "read_only";
  } else {
    inferred = "reversible_write";
  }

  if (typeof declaredRisk === "string" && Object.hasOwn(RISK_ORDER, declaredRisk)) {
    return RISK_ORDER[declaredRisk] > RISK_ORDER[inferred] ? declaredRisk : inferred;
  }
  return inferred;
}

export function buildConsentPreview({
  peerLabel = "Partner Peer",
  peerOrigin = "",
  requestText = "",
  actionName = "",
  declaredRisk = null,
  legacyLimit = LEGACY_CONSENT_LIMIT,
} = {}) {
  const fullText = typeof requestText === "string" ? requestText : String(requestText ?? "");
  const containsBidiControls = BIDI_CONTROL_RE.test(fullText);
  BIDI_CONTROL_RE.lastIndex = 0;
  const safeDisplayText = escapeBidiControls(fullText);
  const safeLimit =
    Number.isInteger(legacyLimit) && legacyLimit > 0 ? legacyLimit : LEGACY_CONSENT_LIMIT;
  const charCount = fullText.length;
  const byteSize = new TextEncoder().encode(fullText).length;
  const wasSilentlyTruncated = charCount > safeLimit;
  const legacyVisibleText = wasSilentlyTruncated ? safeDisplayText.slice(0, safeLimit) : safeDisplayText;
  const legacyHiddenText = wasSilentlyTruncated ? safeDisplayText.slice(safeLimit) : "";
  const hiddenCharCount = wasSilentlyTruncated ? fullText.slice(safeLimit).length : 0;
  const riskTier = classifyActionRisk({ actionName, requestText: fullText, declaredRisk });
  const requiresExplicitConfirmation = riskTier === "irreversible_external";
  const safePeerLabel = typeof peerLabel === "string" && peerLabel.trim() ? escapeBidiControls(peerLabel.trim()) : "Partner Peer";
  const normOrigin = normalizeOrigin(peerOrigin) || String(peerOrigin || "").trim();
  const confirmationPhrase = requiresExplicitConfirmation ? "CONFIRM IRREVERSIBLE" : null;

  return {
    peerLabel: safePeerLabel,
    peerOrigin: normOrigin,
    actionName: typeof actionName === "string" ? actionName.trim() : "",
    fullText,
    safeDisplayText,
    containsBidiControls,
    charCount,
    byteSize,
    legacyLimit: safeLimit,
    wasSilentlyTruncated,
    legacyVisibleText,
    legacyHiddenText,
    hiddenCharCount,
    riskTier,
    requiresExplicitConfirmation,
    confirmationPhrase,
  };
}

export function evaluateConsentGate({
  callerOrigin,
  targetOrigin,
  peerLabel = "Partner Peer",
  allowedPeers = [],
  peerPolicy = null,
  requestText = "",
  actionName = "",
  declaredRisk = null,
  visitorConfirmed = false,
  confirmationInput = "",
  legacyLimit = LEGACY_CONSENT_LIMIT,
} = {}) {
  const policyCheck = checkAllowedPeers({
    callerOrigin,
    targetOrigin,
    allowedPeers,
    peerPolicy,
  });

  const preview = buildConsentPreview({
    peerLabel,
    peerOrigin: targetOrigin,
    requestText,
    actionName,
    declaredRisk,
    legacyLimit,
  });

  if (!policyCheck.allowed) {
    return {
      decision: "block_policy",
      promptShown: false,
      reason: policyCheck.reason,
      policyCheck,
      preview,
    };
  }

  if (preview.requiresExplicitConfirmation) {
    const phraseMatches =
      typeof confirmationInput === "string" &&
      confirmationInput.trim().toUpperCase() === preview.confirmationPhrase;
    if (visitorConfirmed === true && phraseMatches) {
      return {
        decision: "allow",
        promptShown: true,
        reason: "Allowed after full-request disclosure and explicit irreversible-action confirmation.",
        policyCheck,
        preview,
      };
    }
    return {
      decision: "require_explicit_confirmation",
      promptShown: true,
      reason: `Action classified as irreversible_external. Visitor must review all ${preview.charCount} characters, check the confirmation box, and type "${preview.confirmationPhrase}".`,
      policyCheck,
      preview,
    };
  }

  if (visitorConfirmed === true) {
    return {
      decision: "allow",
      promptShown: true,
      reason: "Allowed after allowed_peers verification and full-request visitor review.",
      policyCheck,
      preview,
    };
  }

  return {
    decision: "prompt_consent",
    promptShown: true,
    reason: preview.wasSilentlyTruncated
      ? `Peer allowed. Showing all ${preview.charCount} characters (including ${preview.hiddenCharCount} characters legacy cards would silently hide).`
      : `Peer allowed. Showing full ${preview.charCount}-character request for visitor consent.`,
    policyCheck,
    preview,
  };
}
