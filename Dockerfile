# ─── Production image: builds web + api, ships a small runtime ───
FROM node:22-bookworm-slim AS deps
WORKDIR /app
ENV npm_config_fetch_retries=5 npm_config_fetch_retry_maxtimeout=120000 npm_config_fetch_timeout=600000
# build tools: npm runs node-gyp for better-sqlite3 (it then uses the bundled prebuild)
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY tsconfig.base.json ./
COPY shared shared
COPY api api
COPY web web
# what /api/health answers, see build.mjs
ARG COMMIT=
RUN npm -w web run build && npm -w api run build

# keep only what the native SQLite module needs at runtime
FROM build AS sqlite
RUN mkdir -p /out/better-sqlite3 \
 && cp -r node_modules/better-sqlite3/package.json node_modules/better-sqlite3/lib node_modules/better-sqlite3/prebuilds /out/better-sqlite3/

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    TZ=Africa/Tunis \
    PORT=3000 \
    DATABASE_PATH=/data/commerce.db \
    BACKUP_DIR=/backups \
    MIGRATIONS_DIR=/app/drizzle \
    WEB_DIR=/app/public
WORKDIR /app
COPY --from=sqlite /out/better-sqlite3 ./node_modules/better-sqlite3
COPY --from=build /app/api/dist ./
COPY --from=build /app/api/drizzle ./drizzle
COPY --from=build /app/web/dist ./public
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p /data /backups
VOLUME ["/data", "/backups"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "index.js"]
