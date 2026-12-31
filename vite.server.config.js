// Bundles the battle server into a single plain-Node ESM file.
//
// WHY A BUNDLE AT ALL
// The server reuses the editor's own registries (CombatStats, armorSides,
// fairnessRules, the Zustand stores) so there is exactly one copy of the
// balance. Those modules are written for Vite: they read `import.meta.env` and
// pull in three.js, which imports a .json font without an import attribute.
// Plain `node server/index.js` therefore fails on the import graph, not on
// anything we wrote. Vite resolves all of it, so the output runs on bare Node
// with no loader flags — which is what makes the container simple.
//
//   npm run build:server   → server/dist/server.mjs
//   npm run start:server   → node server/dist/server.mjs

import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    ssr: 'server/index.js',
    outDir: 'server/dist',
    emptyOutDir: true,
    target: 'node20',
    minify: false,          // a readable stack trace is worth more than bytes here
    rollupOptions: {
      output: { entryFileNames: 'server.mjs', format: 'es' },
      // Kept external so they resolve from node_modules at runtime: Rapier
      // loads WASM, and socket.io must be the installed build.
      external: ['socket.io', '@dimforge/rapier3d-compat', 'node:crypto', 'node:http'],
    },
  },
  ssr: {
    target: 'node',
    noExternal: true,       // carry everything except the two below
    external: ['socket.io', '@dimforge/rapier3d-compat'],
  },
  define: {
    // The editor's modules read these; on the server they must be inert.
    'import.meta.env.BASE_URL': JSON.stringify('/'),
    'import.meta.env.DEV': 'false',
    'import.meta.env.PROD': 'true',
  },
})
