# Static Website Release Steps for keepindex.ing

This document defines the exact release procedure for publishing the static product website `keepindex.ing`.

The public product site is static only. It does not host search indexes, private databases, or AI model connections. The personal search application remains installed on personal workstations.

## Primary Hosting Environment: Blade

The production host for `keepindex.ing` is Blade. Blade hosts static assets via an isolated, read-only nginx container behind Traefik and an outbound Cloudflare tunnel.

### Prerequisite Checks

Before deploying, verify the local build and remote connectivity:

1. Confirm that Node.js 22 or newer is installed.
2. Confirm that Bun and npm are available in your path.
3. Confirm that the SSH alias `blade` connects to `blade:~/webhosting/keepindex-site`.
4. Ensure the repository working directory is clean.

### Step 1: Validate and Build the Static Site

Execute the Astro verification and production build inside `website/keepindexing`:

```bash
cd website/keepindexing
npm run check
npm run build
```

The build compiles the site into `website/keepindexing/dist/` with a static 404 handler and XML sitemap index.

### Step 2: Automated Deployment via Script

From the repository root, run the deployment script:

```bash
./website/keepindexing/deploy/deploy-blade.sh
```

The script performs the following operations:

1. Runs `npm run check` and `npm run build` locally.
2. Creates the target directory `blade:~/webhosting/keepindex-site/dist` if it does not already exist.
3. Synchronizes configuration files (`compose.yml`, `nginx.conf`, `Dockerfile`) to Blade.
4. Synchronizes compiled assets from `./dist/` to `blade:~/webhosting/keepindex-site/dist/` using rsync with `--delete`.
5. Builds the local Docker container image (`keepindex-site:local`) and starts the container with a sixty-second health check timeout.
6. Verifies local HTTP responses on Blade through both the loopback diagnostic port (`http://127.0.0.1:8085/`) and the Traefik host route (`Host: keepindex.ing` on port 80).

### Step 3: Manual Deployment Sequence (Fallback)

If you need to perform the deployment steps manually without using `deploy-blade.sh`:

```bash
# 1. Build locally
cd website/keepindexing
npm run check
npm run build

# 2. Stage files onto Blade
ssh blade "mkdir -p ~/webhosting/keepindex-site/dist"
rsync -az deploy/compose.yml deploy/nginx.conf deploy/Dockerfile blade:~/webhosting/keepindex-site/
rsync -az --delete dist/ blade:~/webhosting/keepindex-site/dist/

# 3. Build and restart container on Blade
ssh blade "cd ~/webhosting/keepindex-site && docker compose up -d --build --wait --wait-timeout 60"

# 4. Verify local HTTP endpoints on Blade
ssh blade "curl -fsS -o /dev/null http://127.0.0.1:8085/ && curl -fsS -o /dev/null -H 'Host: keepindex.ing' http://127.0.0.1/"
```

### Step 4: Routing, Ingress, and Cloudflare Configuration

Blade routes public traffic to the nginx container using Traefik and an outbound Cloudflare Tunnel:

- **Container Configuration**: The `keepindex-site` container joins the external Docker network `web`. It runs read-only with ephemeral `tmpfs` mounts for `/var/cache/nginx`, `/var/run`, and `/tmp`.
- **Traefik Ingress**: Traefik intercepts incoming HTTP requests on port 80 matching `Host(\`keepindex.ing\`)`or`Host(\`www.keepindex.ing\`)` and directs traffic to container port 80.
- **Cloudflare Tunnel (`blade-tunnel`)**: The tunnel ID is `246390fe-64ff-4cee-89db-4754247c03c6`. The file `/etc/cloudflared/config.yml` on Blade maps both `keepindex.ing` and `www.keepindex.ing` to `http://localhost:80`.
- **Public DNS Records**: In the Cloudflare dashboard for `keepindex.ing`, CNAME records for apex (`@`) and `www` point to `246390fe-64ff-4cee-89db-4754247c03c6.cfargotunnel.com` with Cloudflare proxy enabled.
- **System Boot Script**: The boot script `/usr/local/sbin/blade-webhosting-up` includes `compose_up "$WEBHOST_ROOT/keepindex-site"` to restart the container automatically following host reboots.

### Step 5: Public Site Verification

Verify that public DNS and TLS certificates are active and answering correctly:

```bash
# Verify apex domain returns HTTP 200 with valid TLS
curl -fsSI https://keepindex.ing/

# Verify www subdomain issues a permanent redirect to apex
curl -sSI https://www.keepindex.ing/ | grep -i 'location'

# Verify key landing pages
curl -fsSI https://keepindex.ing/docs/
curl -fsSI https://keepindex.ing/features/
curl -fsSI https://keepindex.ing/privacy/
curl -fsSI https://keepindex.ing/architecture/

# Verify custom 404 handling
curl -sSI https://keepindex.ing/nonexistent-path-test | grep -i '404'
```

### Rollback Procedure

To roll back to a previous website release:

1. Check out the desired prior commit in a separate Git worktree.
2. Build the website assets in that worktree.
3. Run `./deploy/deploy-blade.sh` to stage and activate the previous build.
4. If you need to stop the static site completely, run `ssh blade 'cd ~/webhosting/keepindex-site && docker compose down'`.

---

## Alternative Hosting Target: Cloudflare Workers

The repository includes configuration for publishing directly as a static Cloudflare Workers project using Wrangler (`website/keepindexing/wrangler.jsonc`).

### Configuration Overview

- **Project Name**: `keepindexing`
- **Compatibility Date**: `2026-08-13`
- **Static Asset Directory**: `./dist`
- **404 Handling**: `404-page` (serves `404.html`)
- **Observability**: Enabled

### Cloudflare Workers Deployment Steps

```bash
cd website/keepindexing
npm run check
npm run build
npx wrangler deploy
```

Wrangler uploads the contents of `./dist` to Cloudflare. By default, the worker becomes reachable at `https://keepindexing.<subdomain>.workers.dev`. To attach a custom domain, configure routes in `wrangler.jsonc` or attach the domain inside the Cloudflare Workers dashboard.
