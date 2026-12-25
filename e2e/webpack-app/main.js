document.querySelector("button").onclick = async () => {
  // Keep the rejection unhandled so the plugin-installed listener sees Webpack's
  // real ChunkLoadError, just as it would in an app without an error boundary.
  const chunk = await import(/* webpackChunkName: "lazy" */ "./lazy.js");
  document.querySelector("output").textContent = chunk.default;
};
