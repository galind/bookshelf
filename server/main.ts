import { createApp, listen } from './app.ts'
const { PORT, HOST, DATA_DIR, APP_ORIGIN } = process.env
listen(
  createApp({ dataDir: DATA_DIR || 'data', origin: APP_ORIGIN }),
  Number(PORT || 3000),
  HOST || '127.0.0.1',
)
