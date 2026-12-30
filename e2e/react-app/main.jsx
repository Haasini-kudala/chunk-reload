import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ChunkReloadBoundary } from "chunk-reload/react";

const LazyPanel = lazy(() => import("./lazy.jsx"));

createRoot(document.getElementById("root")).render(
  <ChunkReloadBoundary fallback={<output>Chunk could not load</output>}>
    <Suspense fallback="Loading">
      <LazyPanel />
    </Suspense>
  </ChunkReloadBoundary>,
);
