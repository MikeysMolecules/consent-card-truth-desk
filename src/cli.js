import { readFileSync } from "node:fs";
import { evaluateConsentGate, safeJsonParse } from "./consentPreview.js";

function parseArgs(argv) {
  const args = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token.startsWith("--") && i + 1 < argv.length) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

export function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    return {
      exitCode: 0,
      stdout: [
        "Usage: consent-card-truth --manifest <agent-manifest.json> --caller <origin> --target <origin> --request <text> [--action <name>] [--risk <tier>] [--confirm <phrase>]",
        "",
        "Audits a cross-site Open Agentic Web partner call against allowed_peers (#300),",
        "full-request disclosure (#384), and irreversible-action confirmation rules.",
      ].join("\n"),
    };
  }

  let allowedPeers = [];
  let peerPolicy = { mode: "closed", deny_origins: [] };
  if (args.manifest) {
    const raw = readFileSync(args.manifest, "utf8");
    const manifest = safeJsonParse(raw);
    if (Array.isArray(manifest?.allowed_peers)) {
      allowedPeers = manifest.allowed_peers;
    }
    if (manifest?.peer_policy && typeof manifest.peer_policy === "object") {
      peerPolicy = manifest.peer_policy;
    }
  }

  const confirmed = Boolean(args.confirm);
  const result = evaluateConsentGate({
    callerOrigin: args.caller || "https://desk.example",
    targetOrigin: args.target || "",
    peerLabel: args.label || "Partner Peer",
    allowedPeers,
    peerPolicy,
    requestText: args.request || "",
    actionName: args.action || "",
    declaredRisk: args.risk || null,
    visitorConfirmed: confirmed,
    confirmationInput: args.confirm || "",
  });

  const exitCode = result.decision === "block_policy" ? 2 : 0;
  return {
    exitCode,
    stdout: JSON.stringify(result, null, 2),
  };
}
