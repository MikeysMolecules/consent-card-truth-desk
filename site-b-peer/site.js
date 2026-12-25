
async function startPeer() {
  const statusEl = document.getElementById("assistant-status");
  const originEl = document.getElementById("peer-origin-value");
  if (originEl) {
    originEl.textContent = window.location.origin;
  }
  const siteBase = new URL("./", import.meta.url).href;
  try {
    const { boot } = await import("./runtime/index.js");
    await boot("#agent-app", {
      originUrl: siteBase,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href
    });
    if (statusEl) {
      statusEl.textContent = "Partner Fulfillment Peer runtime ready on " + window.location.origin;
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = "Runtime status: " + (err && err.message ? err.message : "unavailable");
    }
  }
}

if (typeof window !== "undefined") {
  startPeer();
}
