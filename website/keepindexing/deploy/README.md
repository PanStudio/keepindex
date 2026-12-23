# Static product website on GitHub Pages

This deploys **keepindex.ing**, the public KeepIndex product website, from `panmorphic/keepindex` to GitHub Pages. The personal KeepIndex application runs locally on the user's own computer; this site contains only static product documentation and sample UI data.

## Build and deploy workflow

`.github/workflows/pages.yml` builds and publishes `website/keepindexing/dist/` using GitHub Actions (`actions/upload-pages-artifact` and `actions/deploy-pages`):

- **Triggers**: pushes to `main` touching `website/**` or `.github/workflows/pages.yml`, plus manual `workflow_dispatch`.
- **Build**: Node 22, `npm ci`, `npm run check`, and `npm run build` in `website/keepindexing`.
- **Custom domain**: `website/keepindexing/public/CNAME` sets `keepindex.ing`, and `astro.config.mjs` sets `site: "https://keepindex.ing"` with no base path.
- **Analytics**: optional Google Analytics 4 with Consent Mode v2 (mirroring `pancode.dev`). Set the repository Actions variable `GA4_MEASUREMENT_ID` (`G-...`) to pass `PUBLIC_GA4_MEASUREMENT_ID` during build. When unset, no analytics script, consent banner, or Google CSP origins are emitted.

## DNS records for keepindex.ing

Configure these records at your DNS provider for the `keepindex.ing` zone (remove any legacy tunnel or proxy CNAMEs on `@` and `www`; if using Cloudflare DNS, keep Proxy set to **DNS only / grey cloud** so GitHub Pages can provision and renew TLS):

| Type | Name / Host | Value / Target | Purpose |
| --- | --- | --- | --- |
| `A` | `@` | `185.199.108.153` | GitHub Pages IPv4 apex |
| `A` | `@` | `185.199.109.153` | GitHub Pages IPv4 apex |
| `A` | `@` | `185.199.110.153` | GitHub Pages IPv4 apex |
| `A` | `@` | `185.199.111.153` | GitHub Pages IPv4 apex |
| `AAAA` | `@` | `2606:50c0:8000::153` | GitHub Pages IPv6 apex |
| `AAAA` | `@` | `2606:50c0:8001::153` | GitHub Pages IPv6 apex |
| `AAAA` | `@` | `2606:50c0:8002::153` | GitHub Pages IPv6 apex |
| `AAAA` | `@` | `2606:50c0:8003::153` | GitHub Pages IPv6 apex |
| `CNAME` | `www` | `panmorphic.github.io` | GitHub Pages redirect `www` to apex |
| `TXT` | `_github-pages-challenge-panmorphic` | `<token from panmorphic org settings>` | GitHub organization domain verification |

`.ing` is HSTS-preloaded in browsers, so HTTPS must be enabled in GitHub Pages before announcing the domain.

## GitHub repository and organization settings

1. **Verify the domain on the panmorphic organization** (recommended to prevent subdomain takeover): open **panmorphic → Settings → Pages → Verified domains**, add `keepindex.ing`, publish the `_github-pages-challenge-panmorphic` TXT record above, and click **Verify**.
2. **Enable GitHub Actions as the Pages source**: in `panmorphic/keepindex`, open **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. **Attach the custom domain**: under **Custom domain**, enter `keepindex.ing` and click **Save**. Wait for the DNS check to succeed.
4. **Enforce HTTPS**: once GitHub issues the TLS certificate, check **Enforce HTTPS**.
5. **Configure GA4 (optional)**: in **Settings → Secrets and variables → Actions → Variables**, add `GA4_MEASUREMENT_ID` with the `G-...` measurement ID, then rerun the **Deploy website to GitHub Pages** workflow.

## Verification and rollback

```bash
curl -fsSI https://keepindex.ing/
curl -sSI https://www.keepindex.ing/docs/ | grep -iE '^(http|location):'
curl -fsSI https://keepindex.ing/privacy/
curl -sSI https://keepindex.ing/nonexistent-path-test | head -n 1
```

The apex should answer HTTP 200 over HTTPS, `www` should redirect to `https://keepindex.ing`, and unknown paths should return HTTP 404 via `404.html`.

To roll back, revert the website commit on `main` (or dispatch `.github/workflows/pages.yml` from a known-good commit).
