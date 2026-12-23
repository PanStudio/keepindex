# syntax=docker/dockerfile:1.7

FROM oven/bun:1.3.10-debian AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM dependencies AS build
COPY . .
RUN bun run build
# COPY keeps the file modes of the checkout. A clone made with a private umask
# would otherwise give the runtime user files it cannot read.
RUN chmod -R u=rwX,go=rX package.json LICENSE NOTICE dist server shared cli

FROM oven/bun:1.3.10-debian AS runtime
WORKDIR /app

LABEL org.opencontainers.image.title="KeepIndex" \
      org.opencontainers.image.description="Private search on your computer. Your choice of AI." \
      org.opencontainers.image.source="https://github.com/panmorphic/keepindex" \
      org.opencontainers.image.url="https://keepindex.ing" \
      org.opencontainers.image.version="1.4.1" \
      org.opencontainers.image.licenses="Apache-2.0"

# Local document extraction remains useful in the container: PDF extraction
# uses Poppler and the remaining supported document formats use Pandoc.
RUN DEBIAN_FRONTEND=noninteractive apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates pandoc poppler-utils \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/package.json /app/LICENSE /app/NOTICE ./
COPY --from=dependencies /app/node_modules/hono ./node_modules/hono
COPY --from=build /app/dist ./dist
COPY --from=build --chown=bun:bun /app/server ./server
COPY --from=build --chown=bun:bun /app/shared ./shared
COPY --from=build --chown=bun:bun /app/cli ./cli

RUN mkdir -p /data /home/keepindex/documents \
  && chown -R bun:bun /data /home/keepindex

ENV NODE_ENV=production \
    KEEPINDEX_CONTAINER=1 \
    PORT=5173 \
    KEEPINDEX_DB_PATH=/data/keepindex.sqlite

USER bun
EXPOSE 5173
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=8s --start-period=15s --retries=5 \
  CMD bun -e "const response = await fetch('http://127.0.0.1:5173/api/health'); if (!response.ok) process.exit(1)"

CMD ["bun", "server/production.ts"]
