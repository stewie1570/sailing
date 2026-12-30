import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveVersion } from './game-version.mjs'

const env = { RENDER_GIT_COMMIT: 'abc', RENDER_GIT_REPO_SLUG: 'owner/sailing', RENDER_GIT_BRANCH: 'fix/dock' }
const tag = { ref: 'refs/tags/v1.0.7.411', object: { type: 'commit', sha: 'abc' } }
const push = {
  path: '.github/workflows/test.yml', id: 100, run_number: 412, conclusion: 'success',
  event: 'push', head_sha: 'abc', head_branch: 'fix/dock',
}

test('explicit versions and local builds skip GitHub', async () => {
  const unexpected = () => assert.fail('unexpected request')
  assert.equal(await resolveVersion({ ...env, GAME_VERSION: 'v1.0.3.4' }, unexpected), 'v1.0.3.4')
  assert.equal(await resolveVersion({}, unexpected), '')
})

test('exact releases take precedence, even on another branch', async () => {
  assert.equal(await resolveVersion(env, async () => Response.json([tag])), 'v1.0.7.411')
})

test('a branch gets the tested push version for its exact SHA, not the PR run', async () => {
  const version = await resolveVersion(env, async url => {
    if (url.endsWith('/tags/v')) return Response.json([{ ...tag, object: { type: 'commit', sha: 'other' } }])
    if (url.includes('actions/runs?')) {
      assert.equal(new URL(url).searchParams.get('branch'), 'fix/dock')
      return Response.json({ workflow_runs: [
        { ...push, id: 101, event: 'pull_request', run_number: 413 },
        { ...push, id: 102, head_sha: 'other' },
        push,
      ] })
    }
    assert.ok(url.endsWith('/actions/runs/100/artifacts'))
    return Response.json({ artifacts: [{ name: 'sailing-v1.0.7.412' }] })
  })
  assert.equal(version, 'v1.0.7.412')
})

test('missing CI metadata keeps the timestamp fallback', async () => {
  const request = async url => Response.json(url.endsWith('/tags/v') ? [] : { workflow_runs: [] })
  assert.equal(await resolveVersion(env, request), '')
})
