FROM node:24-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.mjs ./
COPY public ./public
COPY src ./src
COPY shared ./shared
COPY server/catalog.mjs ./server/catalog.mjs
COPY scripts/check-api-changelog.mjs scripts/published-api.json ./scripts/
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4174 PLATFORM_DATABASE=/app/data/live.sqlite
RUN install -d -o node -g node -m 0700 /app/data
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY docs/legal ./docs/legal
RUN chmod a+r /app/package.json && chmod -R a+rX /app/server /app/shared /app/dist /app/docs
USER node
EXPOSE 4174
CMD ["node", "server/index.mjs"]
