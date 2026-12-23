# KeepIndex product website

The static website for [keepindex.ing](https://keepindex.ing), built with Astro and the Lumos for Astro component framework. It describes a single-computer product: selected local files, browser history, local or explicitly selected remote AI, and a local SearXNG container. It has no application API, device pairing, private index, or inference credentials.

## Develop and verify

Node 22.12 or newer is required.

```bash
npm ci
npm run check
npm run build
npm run preview -- --host 127.0.0.1
```

Follow [AGENTS.md](AGENTS.md) and [LUMOS.md](LUMOS.md) for component and styling conventions. The design uses local Bricolage Grotesque and Figtree fonts, ink/ivory surfaces, and green accents. The homepage captures in `src/assets/screens` come from a separate test instance with invented sample notes. Never capture a personal index.

The route pages are in `src/pages`; shared guide, screenshot, and command components own their styles and behavior. The public site uses the Apache-2.0 KeepIndex product identity; the underlying Lumos framework retains its upstream [MIT license](LICENSE).

## Analytics

Optional Google Analytics 4 with Consent Mode v2 mirrors `pancode.dev`. Set `PUBLIC_GA4_MEASUREMENT_ID=G-...` at build time (or configure the `GA4_MEASUREMENT_ID` repository variable in GitHub Actions) to include `/js/analytics.js`, the consent banner, and the Google Analytics CSP origins. When unset, no analytics script or remote origins are emitted.

## Deploy

See [deploy/README.md](deploy/README.md) and [deploy/RELEASE-STEPS.md](deploy/RELEASE-STEPS.md). `.github/workflows/pages.yml` builds and publishes the static `dist/` output from `panmorphic/keepindex` to GitHub Pages for `keepindex.ing`. It never deploys the private application.
