import { chunkReloadWebpackPlugin, type ChunkReloadWebpackPluginOptions } from "./webpack.js";

export type ChunkReloadRspackPluginOptions = ChunkReloadWebpackPluginOptions;

/** Rspack's named plugin entry point uses the shared Webpack/Rspack hooks. */
export class ChunkReloadRspackPlugin {
  readonly apply: ReturnType<typeof chunkReloadWebpackPlugin>["apply"];

  constructor(options: ChunkReloadRspackPluginOptions = {}) {
    this.apply = chunkReloadWebpackPlugin(options).apply;
  }
}
