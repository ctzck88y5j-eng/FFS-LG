# Imagem única: API (NestJS) + interface web (React) no mesmo endereço.
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @erp/api build && pnpm --filter @erp/web exec vite build
ARG APP_BUILD=local
ARG APP_BUILT_AT=
ENV NODE_ENV=production PORT=3000 TZ=Europe/Lisbon APP_BUILD=$APP_BUILD APP_BUILT_AT=$APP_BUILT_AT
EXPOSE 3000
CMD ["sh", "scripts/start.sh"]
