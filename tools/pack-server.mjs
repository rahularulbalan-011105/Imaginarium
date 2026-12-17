// Puts everything a host needs to run the battle server in server/dist: the
// bundle, a two-dependency package.json and a Dockerfile. Nothing else from the
// project is uploaded.     npm run pack:server
import fs from 'node:fs'
import { execSync } from 'node:child_process'
execSync('npx vite build --config vite.server.config.js', { stdio: 'inherit' })
const { dependencies: d } = JSON.parse(fs.readFileSync('package.json'))
const pick = (n) => d[n] || JSON.parse(fs.readFileSync(`node_modules/${n}/package.json`)).version
fs.writeFileSync('server/dist/package.json', JSON.stringify({ name: 'constructa-battle', private: true, type: 'module', scripts: { start: 'node server.mjs' }, engines: { node: '>=20' }, dependencies: { 'socket.io': pick('socket.io'), '@dimforge/rapier3d-compat': pick('@dimforge/rapier3d-compat') } }, null, 2))
fs.writeFileSync('server/dist/Dockerfile', `FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.mjs ./
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]
`)
// The same thing, shaped for Vercel (server/vercel keeps its project link).
fs.mkdirSync('server/vercel/api', { recursive: true })
fs.copyFileSync('server/dist/server.mjs', 'server/vercel/api/battle.mjs')
fs.copyFileSync('server/dist/package.json', 'server/vercel/package.json')
fs.mkdirSync('server/vercel/public', { recursive: true })
fs.writeFileSync('server/vercel/public/robots.txt', ['User-agent: *', 'Disallow: /', ''].join(String.fromCharCode(10)))
fs.writeFileSync('server/vercel/vercel.json', JSON.stringify({ framework: null, buildCommand: '', outputDirectory: 'public', regions: ['bom1'], functions: { 'api/battle.mjs': { maxDuration: 300 } }, rewrites: [{ source: '/(.*)', destination: '/api/battle' }] }, null, 2))
console.log('ready in server/dist and server/vercel')
