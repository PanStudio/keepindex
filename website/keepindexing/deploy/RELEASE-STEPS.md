# Static Website Release Steps for keepindex.ing

This document defines the release procedure for publishing the static product website `keepindex.ing` from `panmorphic/keepindex` to GitHub Pages.

The public product site is static only. It does not host search indexes, private databases, or AI model connections. The personal KeepIndex application remains installed on the user's computer.

## Hosting environment: GitHub Pages

`keepindex.ing` is built and deployed by `.github/workflows/pages.yml` using GitHub Actions (`actions/upload-pages-artifact` and `actions/deploy-pages`).

### Step 1: Validate and build locally

Verify the site with Node.js 22 or newer before opening or merging a PR:

```bash
cd website/keepindexing
npm ci
npm run check
npm run build
```

Confirm that `dist/CNAME` contains `keepindex.ing`, `dist/sitemap-index.xml` and `dist/404.html` exist, and canonical URLs point to `https://keepindex.ing/...` with no base path. To test the GA4 Consent Mode v2 output locally, run `PUBLIC_GA4_MEASUREMENT_ID=G-TEST12345 npm run build` and verify `/js/analytics.js`, the consent banner, and the CSP meta tag in `dist/index.html`.

### Step 2: One-time DNS and GitHub Pages setup

1. At the registrar or DNS provider for `keepindex.ing`, configure the GitHub Pages records listed in [deploy/README.md](README.md):
   - Four apex `A` records (`185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`).
   - Four apex `AAAA` records (`2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`).
   - `CNAME` for `www` pointing to `panmorphic.github.io`.
   - `TXT` for `_github-pages-challenge-panmorphic` with the verification token from **panmorphic → Settings → Pages → Verified domains**.
2. In `panmorphic/keepindex` → **Settings → Pages**:
   - Set **Source** to **GitHub Actions**.
   - Set **Custom domain** to `keepindex.ing` and save.
   - Enable **Enforce HTTPS** once GitHub provisions the certificate.
3. Optional analytics: in **Settings → Secrets and variables → Actions → Variables**, set `GA4_MEASUREMENT_ID` (`G-...`).

### Step 3: Publish

Merge the reviewed changes into `main`. Any push to `main` touching `website/**` or `.github/workflows/pages.yml` automatically builds and deploys the site. You can also trigger a deployment manually from **Actions → Deploy website to GitHub Pages → Run workflow**.

### Step 4: Public site verification

After the `deploy` job succeeds, verify DNS, TLS, routing, and key pages:

```bash
# Verify apex domain returns HTTP 200 with valid TLS
curl -fsSI https://keepindex.ing/

# Verify www subdomain redirects to apex
curl -sSI https://www.keepindex.ing/ | grep -iE '^(http|location):'

# Verify key pages
curl -fsSI https://keepindex.ing/docs/
curl -fsSI https://keepindex.ing/features/
curl -fsSI https://keepindex.ing/privacy/
curl -fsSI https://keepindex.ing/architecture/
curl -fsSI https://keepindex.ing/inference/

# Verify custom 404 handling
curl -sSI https://keepindex.ing/nonexistent-path-test | head -n 1
```

### Rollback procedure

To roll back a broken website release:

1. Revert the offending commit(s) on `main` and push (triggers `.github/workflows/pages.yml` automatically), or
2. Re-run the previous green **Deploy website to GitHub Pages** workflow run from the GitHub Actions UI.
