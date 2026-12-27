import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Plugin } from 'vite'

function version() {
  if (process.env.GAME_VERSION) {
    if (!/^v?\d+\.\d+\.\d+\.\d+$/.test(process.env.GAME_VERSION)) {
      throw new Error('Expected GAME_VERSION in major.minor.patch.build format')
    }
    return process.env.GAME_VERSION
  }

  // A release checkout reproduces its tag. Keep untagged builds on a
  // separate, checkout-local counter without creating or pushing Git refs.
  let series = 'v1.0.0'
  let lastBuild = 0
  try {
    const description = execFileSync('git', ['describe', '--tags', '--match', 'v[0-9]*.*.*.*', '--dirty'],
      { encoding: 'utf8', stdio: 'pipe' }).trim()
    const match = /^(v\d+\.\d+\.\d+)\.(\d+)(-.*)?$/.exec(description)
    if (match) {
      if (!match[3]) return description
      series = match[1]
      lastBuild = Number(match[2])
    }
  } catch {
    // No release tag yet, or the Docker build context excludes Git.
  }
  const counter = '.build-number.local'
  const previous = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0
  const next = Math.max(previous, lastBuild) + 1
  writeFileSync(counter, String(next))
  return series + '.' + next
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
