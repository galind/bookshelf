import { createServer } from 'vite'
import { createApp, listen } from '../server/app.ts'
const runtime = createApp({ dataDir: process.env.DATA_DIR || 'data', development: true })
const server = listen(runtime, Number(process.env.PORT || 5173))
const vite = await createServer({ server: { middlewareMode: true, ws: { server } }, appType: 'spa' })
runtime.app.use(vite.middlewares)
