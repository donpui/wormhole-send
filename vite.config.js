import { defineConfig } from 'vite'

const csp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  // The user can point the app at their own servers. Lighthouse reads robots.txt from the page, so it needs 'self'.
  "connect-src 'self' ws: wss:",
  "base-uri 'none'",
  "form-action 'none'",
  "require-trusted-types-for 'script'", // web/language.js explains the one policy
  'trusted-types page-texts'
].join('; ')

export default defineConfig({
  root: 'web',
  base: './', // GitHub Pages serves the app from a sub-path
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'es2022',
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
