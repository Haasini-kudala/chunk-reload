document.querySelector("button").onclick = async () => {
  // Keep the rejection unhandled so the plugin-installed listener sees the
  // real dynamic import failure, just as it would in an app without an
  // error boundary.
  const chunk = await import("./lazy.js");
  document.querySelector("output").textContent = chunk.default;
};
document.body.dataset.ready = "true";
