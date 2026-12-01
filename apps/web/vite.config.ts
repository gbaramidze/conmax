import { tanstackRouter } from '@tanstack/router-plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// DEV_HTTPS=1: самоподписанный сертификат, чтобы микрофон и камера работали и по адресу в сети (с телефона).
// Браузер один раз предупредит о сертификате — это нормально для разработки.
const https = process.env.DEV_HTTPS === '1'

/**
 * Файлы просмотрщика DWG (cad-viewer) по адресу /cad/…: рабочие потоки, модуль чтения DWG и шрифты — всё со своего сайта.
 * Чтение DWG (LibreDWG) под лицензией GPL-3.0, поэтому файлы раздаются и попадают в сборку только при VITE_DWG_VIEWER=cad
 * (в public/ их класть нельзя: оттуда они уйдут в любую сборку).
 */
function cadAssets(): Plugin {
  const root = import.meta.dirname
  const pkg = (p: string) => path.resolve(root, 'node_modules', p)
  const files: Record<string, string> = {
    'cad/libredwg-parser-worker.js': pkg('@mlightcad/libredwg-converter/dist/libredwg-parser-worker.js'),
    'cad/libredwg-web.wasm': pkg('@mlightcad/libredwg-converter/dist/libredwg-web.wasm'),
    'cad/mtext-renderer-worker.js': pkg('@mlightcad/cad-simple-viewer/dist/mtext-renderer-worker.js'),
    'cad/fonts/LiberationSans-Regular.ttf': path.resolve(root, 'public/pdfjs/standard_fonts/LiberationSans-Regular.ttf'),
    'cad/fonts/NotoSansGeorgian-Regular.woff': pkg('@fontsource/noto-sans-georgian/files/noto-sans-georgian-georgian-400-normal.woff'),
  }
  // Liberation Sans совпадает с Arial по ширине букв (есть кириллица и технические знаки), Noto добавляет грузинский
  const catalog = JSON.stringify([
    { name: ['liberationsans', 'arial', 'helvetica'], file: 'LiberationSans-Regular.ttf', type: 'mesh' },
    { name: ['notosansgeorgian'], file: 'NotoSansGeorgian-Regular.woff', type: 'mesh' },
  ])
  const types: Record<string, string> = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.woff': 'font/woff' }
  return {
    name: 'cad-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').split('?')[0].slice(1)
        if (name === 'cad/fonts/fonts.json') {
          res.setHeader('Content-Type', 'application/json')
          return void res.end(req.method === 'HEAD' ? undefined : catalog)
        }
        if (!Object.hasOwn(files, name)) return next()
        res.setHeader('Content-Type', types[path.extname(name)])
        res.setHeader('Content-Length', statSync(files[name]).size)
        if (req.method === 'HEAD') return void res.end()
        createReadStream(files[name]).pipe(res)
      })
    },
    generateBundle() {
      for (const [fileName, from] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source: readFileSync(from) })
      this.emitFile({ type: 'asset', fileName: 'cad/fonts/fonts.json', source: catalog })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    ...(loadEnv(mode, import.meta.dirname).VITE_DWG_VIEWER === 'cad' ? [cadAssets()] : []),
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    ...(https ? [basicSsl()] : []),
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  server: {
    port: 5173,
    // доступ с других устройств сети: http://<адрес этого компьютера>:5173
    host: true,
    // API Supabase отдаётся через тот же адрес, чтобы телефону не нужен был доступ к 127.0.0.1 компьютера
    proxy: {
      '/supabase': {
        target: 'http://127.0.0.1:54321',
        changeOrigin: true,
        ws: true,
        rewrite: (p) => p.replace(/^\/supabase/, ''),
      },
      // ИИ-помощник (MCP): функция `mcp` отвечает с корня сайта; на сервере то же должен делать Caddy
      '^/mcp(/token|/revoke)?/?(\\?.*)?$': {
        target: 'http://127.0.0.1:54321',
        changeOrigin: true,
        rewrite: (p) => `/functions/v1${p}`,
      },
      '^/\\.well-known/oauth-': {
        target: 'http://127.0.0.1:54321',
        changeOrigin: true,
        rewrite: (p) => `/functions/v1/mcp${p}`,
      },
    },
  },
}))
