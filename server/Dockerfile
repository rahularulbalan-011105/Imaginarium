# Constructa battle server.
#
# The server is BUNDLED by Vite before it gets here (npm run build:server),
# because it reuses the editor's own balance registries and those are written
# for Vite — see vite.server.config.js for why. The image therefore needs only
# the bundle plus the few genuinely-native dependencies.
#
#   docker build -f server/Dockerfile -t constructa-battle .
#   docker run -p 8787:8787 -e ALLOWED_ORIGINS=https://constructa.atumx.in constructa-battle

FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --legacy-peer-deps
COPY . .
RUN npm run build:server

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
# Only the runtime externals from vite.server.config.js. Everything else is in
# the bundle, so this stays small and has no build toolchain in it.
COPY package*.json ./
RUN npm pkg delete scripts && \
    npm install --omit=dev --legacy-peer-deps --no-audit --no-fund \
      socket.io@^4.8.4 @dimforge/rapier3d-compat@^0.19.3 && \
    npm cache clean --force
COPY --from=build /app/server/dist/server.mjs ./server/dist/server.mjs

# Run unprivileged. The node image ships a `node` user for exactly this.
USER node
EXPOSE 8787
ENV PORT=8787

# The health endpoint is the container's own liveness signal, so an orchestrator
# restarts a process that is up but wedged rather than only one that has exited.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/server.mjs"]
