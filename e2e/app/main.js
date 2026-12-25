import { installChunkReload } from "chunk-reload";
import { startVersionCheck } from "chunk-reload/version";

installChunkReload();

const output = document.querySelector("output");

if (new URLSearchParams(window.location.search).get("version") === "1") {
  const banner = document.createElement("p");
  banner.dataset.updateBanner = "";
  banner.hidden = true;
  banner.textContent = "Update available";
  document.body.append(banner);

  const activeIntervals = new Set();
  const originalSetInterval = window.setInterval.bind(window);
  const originalClearInterval = window.clearInterval.bind(window);
  window.setInterval = (handler, timeout, ...args) => {
    const id = originalSetInterval(handler, timeout, ...args);
    activeIntervals.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    activeIntervals.delete(id);
    originalClearInterval(id);
  };

  const originalFetch = window.fetch.bind(window);
  let fetches = 0;
  window.fetch = (...args) => {
    fetches++;
    return originalFetch(...args);
  };

  const updates = [];
  let stop = () => {};
  window.__versionTest = {
    fetches: () => fetches,
    updates,
    activeIntervals: () => activeIntervals.size,
    stop: () => stop(),
  };

  stop = startVersionCheck({
    intervalMs: 50,
    onUpdateAvailable(update) {
      updates.push(update);
      banner.hidden = false;
      banner.textContent = `Update ${update.current} to ${update.latest}`;
    },
  });
}

import("./lazy.js").then(
  (chunk) => {
    // When Vite's preload error is prevented, the tab is about to reload.
    if (chunk) output.textContent = chunk.message;
  },
  () => { output.textContent = "Chunk could not load"; },
);
