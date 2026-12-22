FROM oven/bun:1.4.3 AS bun

FROM node:22-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
ENV MASTRA_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN bun run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    MASTRA_TELEMETRY_DISABLED=1 \
    MASTRA_HOST=0.0.0.0 \
    PORT=4111 \
    INPUT_DIR=/data/input \
    OUTPUT_DIR=/data/output \
    MASTRA_STORAGE_URL=file:/data/storage/mastra.db \
    MASTRA_DUCKDB_PATH=/data/storage/mastra.duckdb
# Node ignores SIGTERM as PID 1, so tini is needed for a prompt `docker stop`
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/.mastra/output /app
RUN mkdir -p /data/input /data/output /data/storage && chown -R node:node /data
VOLUME ["/data/input", "/data/output", "/data/storage"]
WORKDIR /data/storage
USER node
EXPOSE 4111
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["tini", "--"]
CMD ["node", "/app/index.mjs"]
