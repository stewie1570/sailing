import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Plugin } from 'vite'

function version() {
  if (process.env.GAME_VERSION) {
    if (!/^v?\d+\.\d+\.\d+\.\d+$/.test(process.env.GAME_VERSION)) {
      throw new Error('Expected GAME_VERSION in major.minor.patch.build format')
    }
    return process.env.GAME_VERSION
  }

  // Preserve exact release tags, and the release series for later local builds.
  let series = 'v1.0.0'
  try {
    const description = execFileSync('git', ['describe', '--tags', '--match', 'v[0-9]*.*.*.*', '--dirty'],
      { encoding: 'utf8', stdio: 'pipe' }).trim()
    const match = /^(v\d+\.\d+\.\d+)\.\d+(-.*)?$/.exec(description)
    if (match && !match[2]) return description
    if (match) series = match[1]
  } catch {
    // No release tag yet, or Git is absent from the Docker build context.
  }

  // A fresh build environment has no persistent counter. Stamp the bundle
  // once at build time so the same installed release keeps its number offline.
  return series + '.' + Date.now()
}

export function offlineBuild(): Plugin {
  let gameVersion: string
  return {
    name: 'sailing-offline',
    apply: 'build',
    config() {
      gameVersion = version()
      console.log('Building Sailing ' + gameVersion)
      return { define: { 'import.meta.env.GAME_VERSION': JSON.stringify(gameVersion) } }
    },
    writeBundle({ dir }) {
      if (!dir) throw new Error('Missing client output directory')
      writeFileSync(join(dir, 'version.txt'), gameVersion + '\n')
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
