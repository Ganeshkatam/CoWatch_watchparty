# Stage 1: Production dependencies only
FROM node:24.20.0-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# Stage 2: Compile backend TypeScript to JavaScript
FROM node:24.20.0-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY web/global.d.ts ./global.d.ts
COPY server ./server
RUN npx tsc --project server/tsconfig.json --noEmit false --outDir dist --rewriteRelativeImportExtensions \
  && find dist -name "*.test.js" -delete \
  && rm -f dist/server/concurrency_test.js

# Stage 3: Minimal non-root production runtime
FROM node:24.20.0-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY --from=build /app/dist/server ./dist/server
COPY server/words ./server/words
COPY server/prod-ca-2021.crt ./server/prod-ca-2021.crt

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/ping').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server/server.js"]
