// stdout is the Docker build's GAME_VERSION. Empty means use Vite's fallback.
const { GAME_VERSION, RENDER_GIT_COMMIT: sha, RENDER_GIT_REPO_SLUG: repo } = process.env

if (GAME_VERSION) {
  process.stdout.write(GAME_VERSION)
} else if (sha && repo) {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/git/matching-refs/tags/v`, {
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`)

    // The tag job in test.yml pushes lightweight tags directly to commit SHAs.
    const refs = await response.json()
    const tags = refs
      .filter(({ object }) => object.type === 'commit' && object.sha === sha)
      .map(({ ref }) => ref.slice('refs/tags/'.length))
      .filter(tag => /^v\d+\.\d+\.\d+\.\d+$/.test(tag))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))

    if (tags.length) process.stdout.write(tags.at(-1))
    else console.warn(`No release tag for ${sha}. Using the build timestamp.`)
  } catch (error) {
    console.warn(`Tag lookup failed for ${sha}: ${error.message}. Using the build timestamp.`)
  }
}
