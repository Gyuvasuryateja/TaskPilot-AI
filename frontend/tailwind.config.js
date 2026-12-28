import path from 'node:path'
import { fileURLToPath } from 'node:url'

const frontendDir = path.dirname(fileURLToPath(import.meta.url))

export default {
  content: [
    path.join(frontendDir, 'index.html'),
    path.join(frontendDir, 'src/**/*.{ts,tsx}'),
  ],
  theme: { extend: {} },
  plugins: [],
}
