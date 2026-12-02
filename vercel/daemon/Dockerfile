FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --include=dev --workspace=@talentor/api --include-workspace-root=true
COPY apps/api apps/api
RUN npm run build:api

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --omit=dev --workspace=@talentor/api --include-workspace-root=true
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/migrations ./apps/api/migrations
