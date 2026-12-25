import { createHash } from "node:crypto";
import { dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { BuildOptions, Plugin, PluginBuild } from "esbuild";

export interface ChunkReloadEsbuildPluginOptions {
  deployId?: string;
  install?: boolean;
  enabled?: boolean;
}

const PLUGIN_NAME = "chunk-reload";
const SETUP_MODULE = "chunk-reload:setup";
// Load the installer next to this file, wherever the app keeps node_modules.
const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url));

/** Fingerprint what the app would emit without this plugin, so any changed file changes the ID. */
async function fingerprint(esbuild: PluginBuild["esbuild"], options: BuildOptions): Promise<string> {
  const root = options.absWorkingDir ?? process.cwd();
  const { outputFiles } = await esbuild.build({ ...options, write: false, logLevel: "silent" });
  const files = (outputFiles ?? [])
    // Paths relative to the project keep the ID the same on every machine.
    .map(({ path, contents }) => ({ path: relative(root, path).replace(/\\/g, "/"), contents }))
    .filter(({ path }) => !path.endsWith(".map"))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const hash = createHash("sha256");
  for (const { path, contents } of files) {
    hash.update(JSON.stringify([path, contents.byteLength]));
    hash.update(contents);
  }
  return hash.digest("hex").slice(0, 16);
}

/** Wire chunk-reload into browser bundles built by esbuild. */
export function chunkReloadEsbuildPlugin(
  { deployId, install = true, enabled = true }: ChunkReloadEsbuildPluginOptions = {},
): Plugin {
  if (deployId !== undefined && typeof deployId !== "string") {
    throw new TypeError("chunk-reload: deployId must be a string");
  }
  if (typeof enabled !== "boolean" || typeof install !== "boolean") {
    throw new TypeError("chunk-reload: enabled and install must be booleans");
  }

  return {
    name: PLUGIN_NAME,
    setup(build) {
      const { initialOptions } = build;
      const browser = (initialOptions.platform ?? "browser") === "browser";
      if (!enabled || !browser || !initialOptions.bundle) return;

      // Copy the options before adding our own module to them.
      const appOptions: BuildOptions = {
        ...initialOptions,
        plugins: initialOptions.plugins?.filter(plugin => plugin.name !== PLUGIN_NAME),
      };
      initialOptions.inject = [SETUP_MODULE, ...(initialOptions.inject ?? [])];

      // Every entry of one build shares an ID, and a watch rebuild gets a new one.
      let id: Promise<string> | undefined;
      build.onStart(() => {
        id = undefined;
      });
      build.onResolve({ filter: /^chunk-reload:setup$/ }, () => ({
        path: "setup",
        namespace: PLUGIN_NAME,
      }));
      build.onLoad({ filter: /^setup$/, namespace: PLUGIN_NAME }, async () => {
        id ??= deployId?.trim()
          ? Promise.resolve(deployId)
          // The real build reports the same errors, so don't report them twice.
          : fingerprint(build.esbuild, appOptions).catch(() => "");
        const value = await id;
        return {
          contents: [
            install ? 'import "./install-entry.js";' : "",
            // Workers are browser bundles too, but have no window.
            value
              ? `if (typeof window !== "undefined") window.__CHUNK_RELOAD_DEPLOY_ID = ${JSON.stringify(value)};`
              : "",
          ].join("\n"),
          loader: "js",
          resolveDir: PACKAGE_DIR,
        };
      });
    },
  };
}
