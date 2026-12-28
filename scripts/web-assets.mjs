// Precompress final Vite bytes once. Keep the originals for ordinary static
// servers, clients requesting identity and offline inspection.
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export function compressedAssets() {
  return {
    name: 'modesk-compressed-assets',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      for (const file of Object.keys(bundle)) {
        if (!/^assets\/[\w.-]+-[\w-]{8}\.(js|css)$/.test(file)) continue
        const path = join(dir, file)
        const data = await readFile(path)
        if (data.length < 4096) continue
        const brotli = brotliCompressSync(data, {
          params: {
            [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
            [constants.BROTLI_PARAM_QUALITY]: 7,
          },
        })
        await Promise.all([
          writeFile(path + '.gz', gzipSync(data, { level: 6 })),
          writeFile(path + '.br', brotli),
        ])
      }
    },
  }
}
