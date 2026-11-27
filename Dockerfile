# Multi-stage production Dockerfile for GeoPulse Jaipur AV Routing Simulator
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy built frontend, Express server, full OSM graph, and trained 7-day ML artifact
COPY --from=builder /app/dist ./dist
COPY server.ts tsconfig.json ./
COPY src ./src
COPY data/models ./data/models
COPY data/dataset_summary.json ./data/dataset_summary.json

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
