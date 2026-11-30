FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json .npmrc ./

RUN npm ci --omit=dev

COPY tsconfig.json ./
COPY src ./src
COPY migrations ./migrations
COPY scripts/migrate.ts ./scripts/migrate.ts
COPY scripts/init-secrets.mjs ./scripts/init-secrets.mjs

RUN groupadd --system pra \
  && useradd --system --gid pra --home-dir /app --no-create-home pra \
  && chown -R pra:pra /app

USER pra

EXPOSE 7224

CMD ["node", "src/app/index.ts"]
