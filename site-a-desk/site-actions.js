import { checkAllowedPeers, buildConsentPreview, evaluateConsentGate } from "./runtime/consent-preview.js";

const DEFAULT_ALLOWED_PEERS = [
  "http://127.0.0.1:4102",
  "http://localhost:4102",
  "https://partner-peer.intergalacticunlimited.com"
];

const DEFAULT_POLICY = {
  mode: "closed",
  deny_origins: ["https://blocked-tracker.example"]
};

const stagedRequests = [];
const confirmedDispatches = [];

function currentOrigin() {
  if (typeof window !== "undefined" && window.location && window.location.origin) {
    return window.location.origin;
  }
  return "http://127.0.0.1:4101";
}

export function registerActions(actions) {
  actions.register({
    name: "get_desk_state",
    description: "Read the active Consent Card Truth Desk policy, allowed_peers list, and staged request counts.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({
      ok: true,
      origin: currentOrigin(),
      allowedPeers: DEFAULT_ALLOWED_PEERS,
      peerPolicy: DEFAULT_POLICY,
      stagedCount: stagedRequests.length,
      confirmedDispatchCount: confirmedDispatches.length
    })
  });

  actions.register({
    name: "evaluate_peer_consent",
    description: "Run pre-prompt allowed_peers verification, full-request disclosure preview (>140 chars), and risk classification for a partner call.",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: {
        targetOrigin: { type: "string", description: "Target partner origin such as http://127.0.0.1:4102" },
        actionName: { type: "string", description: "Action or tool name being called on the partner." },
        requestText: { type: "string", description: "Full request payload to evaluate." }
      },
      required: ["targetOrigin", "requestText"],
      additionalProperties: false
    },
    execute: (args) => {
      const verdict = evaluateConsentGate({
        callerOrigin: currentOrigin(),
        targetOrigin: args.targetOrigin,
        peerLabel: "Partner Peer",
        allowedPeers: DEFAULT_ALLOWED_PEERS,
        peerPolicy: DEFAULT_POLICY,
        requestText: args.requestText,
        actionName: args.actionName || ""
      });
      return { ok: true, verdict };
    }
  });

  actions.register({
    name: "stage_partner_request",
    description: "Stage a reversible draft partner request after passing allowed_peers verification.",
    effect: "write",
    inputSchema: {
      type: "object",
      properties: {
        targetOrigin: { type: "string", description: "Allowed partner origin." },
        requestText: { type: "string", minLength: 5, maxLength: 4000, description: "Full request payload." }
      },
      required: ["targetOrigin", "requestText"],
      additionalProperties: false
    },
    execute: (args) => {
      const policy = checkAllowedPeers({
        callerOrigin: currentOrigin(),
        targetOrigin: args.targetOrigin,
        allowedPeers: DEFAULT_ALLOWED_PEERS,
        peerPolicy: DEFAULT_POLICY
      });
      if (!policy.allowed) {
        return { ok: false, reason: policy.reason, code: policy.code };
      }
      const preview = buildConsentPreview({
        peerOrigin: args.targetOrigin,
        requestText: args.requestText,
        actionName: "stage_partner_hold"
      });
      const record = {
        stageId: "STAGE-" + (stagedRequests.length + 101),
        targetOrigin: policy.targetOrigin,
        charCount: preview.charCount,
        hiddenIfLegacy: preview.hiddenCharCount,
        createdAt: new Date().toISOString()
      };
      stagedRequests.push(record);
      return { ok: true, staged: record };
    }
  });

  actions.register({
    name: "confirm_irreversible_dispatch",
    description: "Commit an irreversible external partner dispatch after the browser's explicit visitor confirmation dialog.",
    effect: "irreversible",
    inputSchema: {
      type: "object",
      properties: {
        targetOrigin: { type: "string", description: "Allowed partner origin." },
        reference: { type: "string", minLength: 2, maxLength: 64, description: "Reference ID." },
        requestText: { type: "string", minLength: 5, maxLength: 4000, description: "Full untruncated dispatch request." }
      },
      required: ["targetOrigin", "reference", "requestText"],
      additionalProperties: false
    },
    execute: (args) => {
      // Runtime enforces visitor confirmation via effect: "irreversible" before execute runs.
      const policy = checkAllowedPeers({
        callerOrigin: currentOrigin(),
        targetOrigin: args.targetOrigin,
        allowedPeers: DEFAULT_ALLOWED_PEERS,
        peerPolicy: DEFAULT_POLICY
      });
      if (!policy.allowed) {
        return { ok: false, reason: policy.reason, code: policy.code };
      }
      const preview = buildConsentPreview({
        peerOrigin: args.targetOrigin,
        requestText: args.requestText,
        actionName: "commit_partner_dispatch"
      });
      const record = {
        dispatchId: "TRUTH-" + (confirmedDispatches.length + 701),
        reference: args.reference,
        targetOrigin: policy.targetOrigin,
        charCount: preview.charCount,
        committedAt: new Date().toISOString()
      };
      confirmedDispatches.push(record);
      return { ok: true, dispatch: record };
    }
  });
}
