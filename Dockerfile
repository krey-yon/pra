FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json .npmrc ./

RUN npm ci --omit=dev

COPY tsconfig.json ./
COPY src ./src

RUN groupadd --system pra \
  && useradd --system --gid pra --home-dir /app --no-create-home pra \
  && chown -R pra:pra /app

USER pra

EXPOSE 7224

CMD ["node", "src/app/index.ts"]
