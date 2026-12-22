import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

const target = process.env.KEEL_API ?? 'http://127.0.0.1:8077';
export default defineConfig({
  plugins: [react(), tailwind()],
  server: { port: 5177, proxy: { '/api': target, '/hook': target, '/ws': { target: target.replace(/^http/, 'ws'), ws: true } } },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500, rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'cm', test: /[\\/](@codemirror|@lezer|codemirror)[\\/]/ }, { name: 'xterm', test: /[\\/]@xterm[\\/]/ }, { name: 'md', test: /[\\/](react-markdown|remark-|micromark|mdast|hast|unified|highlight\.js)/ }, { name: 'vendor', test: /[\\/]node_modules[\\/](react|react-dom|scheduler|@tanstack)[\\/]/ }] } } } },
});
