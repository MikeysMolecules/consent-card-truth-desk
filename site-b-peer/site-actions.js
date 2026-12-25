const PARTNER_SLOTS = [
  { id: "slot-tue-am", day: "Tuesday", window: "09:00-12:00", capacity: 4, status: "open" },
  { id: "slot-wed-pm", day: "Wednesday", window: "13:00-17:00", capacity: 2, status: "open" },
  { id: "slot-thu-am", day: "Thursday", window: "09:00-12:00", capacity: 5, status: "open" }
];

const holds = [];
const dispatches = [];

function getStatus() {
  return {
    ok: true,
    peerName: "Partner Fulfillment Peer",
    policyMode: "closed",
    openSlots: PARTNER_SLOTS.length,
    activeHolds: holds.length,
    committedDispatches: dispatches.length,
    slots: PARTNER_SLOTS
  };
}

function checkAvailability(args) {
  const day = typeof args?.day === "string" ? args.day.trim().toLowerCase() : "";
  const matches = day
    ? PARTNER_SLOTS.filter((s) => s.day.toLowerCase() === day)
    : PARTNER_SLOTS;
  return { ok: true, matches };
}

function stageHold(args) {
  const ref = typeof args?.reference === "string" ? args.reference.trim() : "";
  const slotId = typeof args?.slotId === "string" ? args.slotId.trim() : "";
  if (!ref || !slotId) {
    return { ok: false, reason: "reference and slotId are required." };
  }
  const slot = PARTNER_SLOTS.find((s) => s.id === slotId);
  if (!slot) {
    return { ok: false, reason: "Unknown slotId." };
  }
  const record = {
    holdId: "HOLD-" + (holds.length + 101),
    reference: ref,
    slotId,
    reversible: true,
    createdAt: new Date().toISOString()
  };
  holds.push(record);
  return { ok: true, hold: record };
}

function commitDispatch(args) {
  const ref = typeof args?.reference === "string" ? args.reference.trim() : "";
  const payload = typeof args?.instructions === "string" ? args.instructions.trim() : "";
  if (!ref || !payload) {
    return { ok: false, reason: "reference and instructions are required." };
  }
  const record = {
    dispatchId: "DISP-" + (dispatches.length + 501),
    reference: ref,
    instructionsLength: payload.length,
    irreversible: true,
    committedAt: new Date().toISOString()
  };
  dispatches.push(record);
  return { ok: true, dispatch: record };
}

export function registerActions(actions) {
  actions.register({
    name: "get_partner_status",
    description: "Read current partner fulfillment peer status, open slot count, and policy mode.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: getStatus
  });
  actions.register({
    name: "check_slot_availability",
    description: "Check available partner fulfillment slots, optionally filtered by day of week.",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: {
        day: { type: "string", description: "Optional day name such as Tuesday, Wednesday, or Thursday." }
      },
      additionalProperties: false
    },
    execute: checkAvailability
  });
  actions.register({
    name: "stage_partner_hold",
    description: "Stage a reversible fulfillment hold for a reference and slot ID.",
    effect: "write",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", minLength: 2, maxLength: 64, description: "Order or request reference code." },
        slotId: { type: "string", enum: ["slot-tue-am", "slot-wed-pm", "slot-thu-am"], description: "Slot ID from check_slot_availability." }
      },
      required: ["reference", "slotId"],
      additionalProperties: false
    },
    execute: stageHold
  });
  actions.register({
    name: "commit_partner_dispatch",
    description: "Commit an irreversible external partner dispatch with full instructions after explicit visitor confirmation.",
    effect: "irreversible",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", minLength: 2, maxLength: 64, description: "Order or request reference code." },
        instructions: { type: "string", minLength: 5, maxLength: 4000, description: "Full untruncated dispatch instructions." }
      },
      required: ["reference", "instructions"],
      additionalProperties: false
    },
    execute: commitDispatch
  });
}
