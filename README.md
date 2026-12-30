# chunk-reload

After a deploy, a browser tab whose JavaScript chunk 404s reloads once and picks up the new build.

That failure often shows up as `ChunkLoadError: Loading chunk`.

## Install

```sh
npm install chunk-reload
```

Add this import once at the top of your app's client entry file (for example `src/main.ts`):

```ts
import "chunk-reload/install"
```

That import is enough for most apps. For Vite, Webpack, Rspack, or esbuild plugins, framework adapters, options, and deploy IDs, see [Docs](#docs).

## Docs

**Setup:** [Install and options](https://github.com/jeeem/chunk-reload/blob/main/docs/install.md) · [Deploy IDs](https://github.com/jeeem/chunk-reload/blob/main/docs/deploy-id.md) · [Behavior](https://github.com/jeeem/chunk-reload/blob/main/docs/behavior.md) · [First session](https://github.com/jeeem/chunk-reload/blob/main/docs/first-session.md)

**Bundler plugins:** [Vite](https://github.com/jeeem/chunk-reload/blob/main/docs/vite-plugin.md) · [Webpack](https://github.com/jeeem/chunk-reload/blob/main/docs/webpack-plugin.md) · [Rspack](https://github.com/jeeem/chunk-reload/blob/main/docs/rspack-plugin.md) · [esbuild](https://github.com/jeeem/chunk-reload/blob/main/docs/esbuild-plugin.md) · [Module Federation](https://github.com/jeeem/chunk-reload/blob/main/docs/module-federation.md)

**Frameworks:** [Framework recipes](https://github.com/jeeem/chunk-reload/blob/main/docs/framework-recipes.md) · [React](https://github.com/jeeem/chunk-reload/blob/main/docs/react.md) · [React Router](https://github.com/jeeem/chunk-reload/blob/main/docs/react-router.md) · [TanStack Router](https://github.com/jeeem/chunk-reload/blob/main/docs/tanstack-router.md) · [Next.js](https://github.com/jeeem/chunk-reload/blob/main/docs/nextjs.md) · [Vue](https://github.com/jeeem/chunk-reload/blob/main/docs/vue.md) · [Nuxt](https://github.com/jeeem/chunk-reload/blob/main/docs/nuxt.md) · [SvelteKit](https://github.com/jeeem/chunk-reload/blob/main/docs/sveltekit.md) · [Angular](https://github.com/jeeem/chunk-reload/blob/main/docs/angular.md) · [Astro](https://github.com/jeeem/chunk-reload/blob/main/docs/astro.md)

**Also useful:** [Version polling](https://github.com/jeeem/chunk-reload/blob/main/docs/version.md) · [Service Worker recovery](https://github.com/jeeem/chunk-reload/blob/main/docs/sw.md) · [Chunk-load error reference](https://github.com/jeeem/chunk-reload/blob/main/docs/error-reference.md) · [Caught errors](https://github.com/jeeem/chunk-reload/blob/main/docs/caught-errors.md) · [Troubleshooting](https://github.com/jeeem/chunk-reload/blob/main/docs/troubleshooting.md) · [CDN and caching](https://github.com/jeeem/chunk-reload/blob/main/docs/cdn-caching.md) · [Error monitoring](https://github.com/jeeem/chunk-reload/blob/main/docs/error-monitoring.md) · [bfcache and Service Workers](https://github.com/jeeem/chunk-reload/blob/main/docs/bfcache-and-service-workers.md) · [Content Security Policy](https://github.com/jeeem/chunk-reload/blob/main/docs/csp.md)

## Related package

For module scripts served as `text/html` after a deploy, see [module-script-html](https://github.com/jeeem/module-script-html).

## Contributing

Issues and pull requests: https://github.com/jeeem/chunk-reload. See [CONTRIBUTING.md](https://github.com/jeeem/chunk-reload/blob/main/CONTRIBUTING.md) and [AGENTS.md](https://github.com/jeeem/chunk-reload/blob/main/AGENTS.md).

If you find this package useful, please star the repo on GitHub.
