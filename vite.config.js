import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const shim = name => fileURLToPath(new URL(`./web/shims/${name}.js`, import.meta.url))

const csp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  'connect-src ws: wss:', // the user can point the app at their own servers
  "base-uri 'none'",
  "form-action 'none'",
  "require-trusted-types-for 'script'", // web/language.js explains the one policy
  'trusted-types page-texts'
].join('; ')

export default defineConfig({
  root: 'web',
  base: './', // GitHub Pages serves the app from a sub-path
  resolve: {
    // The pinned web-spake2-js reaches for Node modules. These make it use its
    // own JavaScript implementations instead. Remove once a fixed version is pinned.
    alias: [
      { find: /^futoin-hkdf$/, replacement: shim('unavailable') },
      { find: /^(buffer|crypto|util)$/, replacement: shim('empty') }
    ]
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
    // One script. web-spake2-js awaits its optional imports before anything runs,
    // so as separate files they would leave the page dead until they arrive.
    rolldownOptions: { output: { codeSplitting: false } }
  },
  plugins: [{
    name: 'csp',
    apply: 'build', // the dev server injects inline styles
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }
    ]
  }]
})
