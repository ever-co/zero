# Ever Zero — Docusaurus documentation site (zero-docs.ever.co)
# Multi-stage build: prune the monorepo → install → build static site → serve via nginx.

FROM node:26.15.1-alpine AS base

# Node 25+ no longer ships corepack (on node:26 a bare `corepack enable` exits 127), so install it
# from npm first.
RUN npm install -g corepack@0.36.0 && \
    corepack enable && \
    corepack prepare pnpm@9.15.0 --activate && \
    npm install -g turbo@^2

ENV CI=true

#-- Pruner: isolate the docs workspace and produce a lean build context
FROM base AS pruner
WORKDIR /app
COPY . .
RUN turbo prune --scope=ever-zero-docs --docker

#-- Installer + Builder: install deps and build the static site
FROM base AS builder
WORKDIR /app

ENV NODE_ENV=production

# Install dependencies first (lockfile + package.jsons only — better layer cache).
# --prod=false: NODE_ENV=production would otherwise skip devDependencies, but the
# Docusaurus build needs them (tailwindcss/@tailwindcss/postcss, tsconfig types).
# Only the static build output ships — the runtime stage is nginx-only.
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile --prod=false

# Copy the rest of the pruned sources
COPY --from=pruner /app/out/full/ .

# Docusaurus reads markdown from ../../docs/ (the repo-root docs folder, including
# docs/specs/). turbo prune doesn't follow non-workspace path references, so copy
# it explicitly.
COPY docs/ ./docs/

# Build the static site
RUN pnpm --filter ever-zero-docs build

#-- Runtime: nginx serving the static build output
FROM nginx:1.27-alpine

COPY .deploy/docker/docs/nginx.conf /etc/nginx/conf.d/default.conf

RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/apps/docs/build /usr/share/nginx/html

EXPOSE 80

# nginx:alpine ships an entrypoint that boots nginx in the foreground
