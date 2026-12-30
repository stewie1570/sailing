// Render builds the branch push, whereas the pull_request run tests a merge.
export async function resolveVersion(env, request = fetch) {
  const { GAME_VERSION, RENDER_GIT_COMMIT: sha, RENDER_GIT_REPO_SLUG: repo, RENDER_GIT_BRANCH: branch } = env
  if (GAME_VERSION) return GAME_VERSION
  if (!sha || !repo) return ''

  const signal = AbortSignal.timeout(10000)
  async function github(path) {
    const response = await request(`https://api.github.com/repos/${repo}/${path}`, { signal })
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`)
    return response.json()
  }

  // The release job pushes lightweight tags directly to commit SHAs.
  const refs = await github('git/matching-refs/tags/v')
  const tags = refs
    .filter(({ object }) => object.type === 'commit' && object.sha === sha)
    .map(({ ref }) => ref.slice('refs/tags/'.length))
    .filter(tag => /^v\d+\.\d+\.\d+\.\d+$/.test(tag))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (tags.length) return tags.at(-1)

  if (!branch || branch === 'main') return ''
  const query = new URLSearchParams({ head_sha: sha, branch, event: 'push', status: 'success' })
  const { workflow_runs } = await github(`actions/runs?${query}`)
  const run = workflow_runs.find(r => r.path === '.github/workflows/test.yml'
    && r.event === 'push' && r.head_sha === sha && r.head_branch === branch && r.conclusion === 'success')
  if (!run) return ''

  // Read the version CI calculated at build time, even if main has advanced since.
  const { artifacts } = await github(`actions/runs/${run.id}/artifacts`)
  const marker = artifacts.find(a => !a.expired && /^sailing-v\d+\.\d+\.\d+\.\d+$/.test(a.name)
    && a.name.endsWith('.' + run.run_number))
  return marker ? marker.name.slice('sailing-'.length) : ''
}

if (import.meta.main) {
  // stdout feeds GAME_VERSION in Docker. Empty lets Vite use its timestamp fallback.
  try {
    const version = await resolveVersion(process.env)
    if (version) process.stdout.write(version)
    else if (process.env.RENDER_GIT_COMMIT) {
      console.warn(`No release tag or CI build found for ${process.env.RENDER_GIT_COMMIT}. Using the build timestamp.`)
    }
  } catch (error) {
    console.warn(`Version lookup failed: ${error.message}. Using the build timestamp.`)
  }
}
