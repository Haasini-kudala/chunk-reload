const output = document.querySelector("output");

async function load(importChunk) {
  try {
    const chunk = await importChunk();
    if (chunk) output.textContent = chunk.default;
  } catch {
    output.textContent = "Chunk could not load";
  }
}

document.querySelector("#load").onclick = () => load(() => import("./lazy.js"));
document.querySelector("#missing").onclick = () => load(() => import("./missing.js"));
document.body.dataset.ready = "true";
