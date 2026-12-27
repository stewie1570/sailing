import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Plugin } from 'vite'

function version() {
  if (process.env.GAME_VERSION) return process.env.GAME_VERSION
  try {
    return execFileSync('git', ['describe', '--tags', '--always', '--dirty'], { encoding: 'utf8', stdio: 'pipe' }).trim()
  } catch {
    return 'untagged'
  }
}

export function offlineBuild(): Plugin {
  return {
    name: 'sailing-offline',
    apply: 'build',
    config: () => ({ define: { 'import.meta.env.GAME_VERSION': JSON.stringify(version()) } }),
    writeBundle({ dir }) {
      if (!dir) throw new Error('Missing client output directory')
      // Include public/ (especially map data) as well as every emitted chunk.
      const assets: Record<string, string> = {}
      for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!file.isFile()) continue
        const path = join(file.parentPath, file.name)
        const url = '/' + relative(dir, path).replaceAll('\\', '/')
        if (url === '/sw.js') continue
        assets[url] = 'sha256-' + createHash('sha256').update(readFileSync(path)).digest('base64')
      }
      const source = 'const ASSETS = ' + JSON.stringify(assets) + '\n' + readFileSync('sw.js', 'utf8')
      const id = createHash('sha256').update(source).digest('hex')
      writeFileSync(join(dir, 'sw.js'), `const CACHE = '${id}'\n${source}`)
    },
  }
}
