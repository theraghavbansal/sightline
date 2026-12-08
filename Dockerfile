FROM node:24-slim

WORKDIR /app

# Install workspace dependencies on the target Linux architecture (needed for @resvg/resvg-js)
COPY package.json package-lock.json ./
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
RUN npm ci

# Copy application source, compile frontend bundle, and pre-seed flagship dataset for instant cold-boot
COPY apps ./apps
COPY scripts ./scripts
RUN npm run build \
  && mkdir -p /app/seed_data/assets /data/assets \
  && SIGHTLINE_DB_PATH=/app/seed_data/sightline.db SIGHTLINE_ASSETS_DIR=/app/seed_data/assets npm --workspace apps/server run seed

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV SIGHTLINE_DB_PATH=/data/sightline.db
ENV SIGHTLINE_ASSETS_DIR=/data/assets
ENV SIGHTLINE_SEED_DB=/app/seed_data/sightline.db
ENV SIGHTLINE_SEED_ASSETS=/app/seed_data/assets

VOLUME ["/data"]
EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server/src/index.ts"]
