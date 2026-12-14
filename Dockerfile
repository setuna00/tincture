# syntax=docker/dockerfile:1
# Tincture server image: the same server/ as the desktop app, in server mode, serving the release renderer on one port.
# The build stage runs on the build machine's own architecture (its output is plain JS plus one SQLite prebuild for the target),
# so a multi-arch build (linux/amd64, linux/arm64) needs no emulation for the heavy steps.
ARG NODE_VERSION=24

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-slim AS build
ARG TARGETARCH
WORKDIR /src
# Electron is a dev dependency of the desktop build; the server build never runs it.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 CI=1
RUN npm install -g pnpm@10.34.6
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=tincture-pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN node scripts/build-server.mjs --arch ${TARGETARCH}

FROM node:${NODE_VERSION}-slim
# The release workflow passes the package version; a local build without it is labeled "dev".
ARG VERSION=dev
LABEL org.opencontainers.image.title="Tincture" \
      org.opencontainers.image.description="Prompt editor for NovelAI image generation, server mode" \
      org.opencontainers.image.source="https://github.com/setuna00/tincture" \
      org.opencontainers.image.url="https://github.com/setuna00/tincture" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${VERSION}"
ENV NODE_ENV=production \
    PE_SERVER=1 \
    PE_HOST=0.0.0.0 \
    PE_PORT=4520 \
    PE_STATIC_DIR=/app/www \
    PE_LIBRARY_DIR=/data/library \
    PE_APP_DIR=/data/app
WORKDIR /app
COPY --from=build /src/dist-server ./
# A named volume copies this ownership, so the unprivileged node user (1000:1000) can write to /data.
RUN mkdir -p /data/library /data/app && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 4520
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4520/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.mjs"]
