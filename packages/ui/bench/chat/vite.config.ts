import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** With BENCH_COUNT set, keeps every class list tailwind-merge merges on `window.merged`, and
 *  those `cx` merges on `window.cxMerged`, so the runner can count them; a build to time leaves
 *  both as they ship. */
const countMerges = (): Plugin => ({
  name: 'bench-count-merges',
  transform(code, id) {
    if (!process.env['BENCH_COUNT']) {
      return null
    }
    const swap = (from: string, to: string) => {
      if (!code.includes(from)) {
        throw new Error(`${id} no longer reads as the count expects`)
      }
      return code.replace(from, to)
    }
    if (id.includes('/tailwind-merge/dist/bundle-mjs')) {
      return swap(
        'return (...args) => functionToCall(twJoin(...args));',
        'return (...args) => { const list = twJoin(...args); (globalThis.merged ??= []).push(list); return functionToCall(list); };',
      )
    }
    if (id.endsWith('/packages/ui/src/cx.ts')) {
      return swap(
        'return twMerge(clsx(inputs))',
        'const list = clsx(inputs); (globalThis.cxMerged ??= []).push(list); return twMerge(list)',
      )
    }
    return null
  },
})

// Built like a host's production bundle, into `bench/chat/dist`. The class merge is a chunk of
// its own, so a CPU profile tells the time spent in it by the file it ran in.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react(), countMerges()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: (id) =>
          /\/node_modules\/(tailwind-merge|clsx)\/|\/packages\/ui\/src\/cx\.ts$/.test(id)
            ? 'merge'
            : undefined,
      },
    },
  },
})
