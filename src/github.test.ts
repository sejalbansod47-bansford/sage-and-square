import { afterEach, expect, it, vi } from 'vitest'
import { newProject } from './art'
import { chooseRepositoryKey, gitHubSetupLinks, listArt, listInstalledRepositories, openArt, pushArt, resolveGitHubLink, validateSettings, verifyLink } from './github'

vi.mock('./formats', () => ({
  exportPNG: () => 'data:image/png;base64,UE5H',
  exportGIF: () => Uint8Array.of(71, 73, 70),
  exportPiskel: () => '{"piskel":{}}',
  importPiskel: async () => newProject('Remote art', 8, 8),
}))

const settings = { owner: 'example', repo: 'art-studio', token: 'synthetic-test-token' }
const id = '00000000-0000-4000-8000-000000000001'
const json = (data: unknown, status = 200) => Response.json(data, { status })
const target = 'https://api.github.com/repos/example/art-studio'
afterEach(() => vi.unstubAllGlobals())

it('lists pinned GitHub thumbnails without downloading Piskel sources until opened', async () => {
  const get = vi.fn(async (url: string, config: RequestInit) => {
    expect(config.cache).toBe('no-store')
    const path = url.slice(target.length)
    switch (path) {
      case '': return json({ default_branch: 'main' })
      case '/git/ref/heads/main': return json({ object: { sha: 'head' } })
      case '/git/commits/head': return json({ tree: { sha: 'root' } })
      case '/git/trees/root': return json({ tree: [{ path: 'art', type: 'tree', sha: 'art' }] })
      case '/git/trees/art': return json({ tree: [{ path: id, type: 'tree', sha: 'project' }] })
      case '/contents/art/' + id + '/project.json?ref=head': return json({ name: 'Remote art', width: 8, height: 8 })
      case '/contents/art/' + id + '/preview.png?ref=head': return new Response('PNG')
      case '/contents/art/' + id + '/project.piskel?ref=head': return new Response('{"piskel":{}}')
      default: throw new Error('Unexpected request: ' + url)
    }
  })
  vi.stubGlobal('fetch', get)
  const gallery = await listArt(settings)
  expect(gallery).toEqual([{ id, revision: 'head', name: 'Remote art', width: 8, height: 8, thumbnail: 'data:image/png;base64,UE5H' }])
  expect(get.mock.calls.some(([url]) => url.includes('project.piskel'))).toBe(false)
  expect(await openArt(settings, gallery[0])).toMatchObject({ id, name: 'Remote art' })
  expect(get.mock.lastCall?.[0]).toBe(target + '/contents/art/' + id + '/project.piskel?ref=head')
})

it('shows an empty gallery before first Push and initializes an empty repository only when saving', async () => {
  let initialized = false, blobs = 0
  const request = vi.fn(async (url: string, config: RequestInit) => {
    const path = url.slice(target.length)
    switch (path) {
      case '': return json({ default_branch: 'main' })
      case '/git/ref/heads/main': return initialized ? json({ object: { sha: 'init' } }) : json({ message: 'Git Repository is empty.' }, 409)
      case '/contents/.sage-and-square':
        expect(config.method).toBe('PUT')
        initialized = true
        return json({}, 201)
      case '/git/commits/init': return json({ tree: { sha: 'root' } })
      case '/git/blobs': return json({ sha: 'blob-' + ++blobs }, 201)
      case '/git/trees': {
        const data = JSON.parse(String(config.body))
        expect(data.base_tree).toBe('root')
        expect(data.tree.map(({ path }: { path: string }) => path.split('/').at(-1))).toEqual(['preview.png', 'animation.gif', 'project.piskel', 'project.json'])
        return json({ sha: 'next' }, 201)
      }
      case '/git/commits':
        expect(JSON.parse(String(config.body))).toMatchObject({ tree: 'next', parents: ['init'] })
        return json({ sha: 'saved' }, 201)
      case '/git/refs/heads/main':
        expect(config.method).toBe('PATCH')
        expect(JSON.parse(String(config.body))).toEqual({ sha: 'saved', force: false })
        return json({})
      default: throw new Error('Unexpected request: ' + url)
    }
  })
  vi.stubGlobal('fetch', request)
  expect(await listArt(settings)).toEqual([])
  expect(initialized).toBe(false)
  expect(await pushArt(settings, newProject('Drawing', 8, 8))).toEqual({ url: 'https://github.com/example/art-studio/commit/saved', changed: true })
  expect(blobs).toBe(4)
})

it('validates owner, repository and token formatting with actionable errors', () => {
  expect(() => validateSettings({ owner: 'example', repo: 'https://github.com/example/art', token: 'tok' })).toThrow(/not a URL or owner\/repo/i)
  expect(() => validateSettings({ owner: 'example', repo: 'example/art', token: 'tok' })).toThrow(/not a URL or owner\/repo/i)
  expect(() => validateSettings({ owner: 'example', repo: 'art', token: 'tok with space' })).toThrow(/no spaces or line breaks/i)
  expect(() => validateSettings(settings)).not.toThrow()
})

it('verifies GitHub link and reports friendly errors for 401, 403, read-only, 404, and offline', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ default_branch: 'main', permissions: { push: true } })))
  await expect(verifyLink(settings)).resolves.toBeUndefined()

  vi.stubGlobal('fetch', vi.fn(async () => json({ default_branch: 'main', permissions: { push: false } })))
  await expect(verifyLink(settings)).rejects.toThrow(/read-only.*Contents: Read and write/i)

  vi.stubGlobal('fetch', vi.fn(async () => json({ message: 'Bad credentials' }, 401)))
  await expect(verifyLink(settings)).rejects.toThrow(/rejected your token \(401\)/i)

  vi.stubGlobal('fetch', vi.fn(async () => json({ message: 'Resource not accessible by personal access token' }, 403)))
  await expect(verifyLink(settings)).rejects.toThrow(/denied access \(403\).*Contents: Read and write/i)

  vi.stubGlobal('fetch', vi.fn(async () => json({ message: 'Not Found' }, 404)))
  await expect(verifyLink(settings)).rejects.toThrow(/not found on GitHub \(404\)/i)

  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  await expect(verifyLink(settings)).rejects.toThrow(/Could not reach GitHub/i)
})

it('prefills GitHub setup URLs without selecting a repository or broadening token access', () => {
  const { createRepo, createToken } = gitHubSetupLinks('sage-art', 'example-org')
  const repo = new URL(createRepo), token = new URL(createToken)
  expect(repo.origin + repo.pathname).toBe('https://github.com/new')
  expect(Object.fromEntries(repo.searchParams)).toEqual({ name: 'sage-art', visibility: 'private', description: 'Pixel art from Sage & Square' })
  expect(token.origin + token.pathname).toBe('https://github.com/settings/personal-access-tokens/new')
  expect(Object.fromEntries(token.searchParams)).toEqual({
    name: 'Sage & Square art', description: 'Save pixel art from Sage & Square', expires_in: '90', contents: 'write', target_name: 'example-org',
  })
  expect(new URL(gitHubSetupLinks('sage-art', '').createToken).searchParams.has('target_name')).toBe(false)
})

it('detects the owner for personal art and verifies access with the same token', async () => {
  const request = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.headers).toMatchObject({ Authorization: 'Bearer ' + settings.token })
    if (url === 'https://api.github.com/user') return json({ login: 'example' })
    if (url === target) return json({ permissions: { push: true } })
    throw new Error('Unexpected request: ' + url)
  })
  vi.stubGlobal('fetch', request)
  await expect(resolveGitHubLink({ ...settings, owner: '' })).resolves.toEqual(settings)
  expect(request.mock.calls.map(([url]) => url)).toEqual(['https://api.github.com/user', target])
})

it('uses the current OAuth token and retries a GitHub 401 once with a refreshed token', async () => {
  const getToken = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second')
  const request = vi.fn()
    .mockResolvedValueOnce(json({ message: 'Bad credentials' }, 401))
    .mockResolvedValueOnce(json({ permissions: { push: true } }))
  vi.stubGlobal('fetch', request)
  await expect(verifyLink({ ...settings, getToken })).resolves.toBeUndefined()
  expect(getToken.mock.calls).toEqual([[], ['first']])
  expect(request.mock.calls.map(([url, init]) => [url, init.headers.Authorization])).toEqual([
    [target, 'Bearer first'], [target, 'Bearer second'],
  ])
})

it('keeps the current repository selection on refresh when it is still available', () => {
  const other = { owner: 'Example', repo: 'Other-Art' }
  expect(chooseRepositoryKey([settings, other], 'example/other-art', settings)).toBe('example/other-art')
  expect(chooseRepositoryKey([settings], 'example/other-art', settings)).toBe('example/art-studio')
  expect(chooseRepositoryKey([other], 'example/removed', settings)).toBe('')
})

it('lists writable, unarchived repositories available through each installation', async () => {
  const request = vi.fn(async (url: string) => {
    const path = new URL(url).pathname
    if (path === '/user/installations') return json({ installations: [{ id: 17 }, { id: 23 }] })
    if (path === '/user/installations/17/repositories') return json({ repositories: [
      { name: 'pixel-art', owner: { login: 'studio' }, permissions: { push: true } },
      { name: 'readonly-art', owner: { login: 'studio' }, permissions: { push: false } },
    ] })
    if (path === '/user/installations/23/repositories') return json({ repositories: [
      { name: 'paint', owner: { login: 'example' } },
      { name: 'archived-art', owner: { login: 'example' }, archived: true },
    ] })
    throw new Error('Unexpected request')
  })
  vi.stubGlobal('fetch', request)
  expect(await listInstalledRepositories(settings.token)).toEqual([
    { owner: 'example', repo: 'paint' }, { owner: 'studio', repo: 'pixel-art' },
  ])
})

it.each([
  'https://github.com/example/art-studio',
  'https://www.github.com/example/art-studio/',
  ' https://github.com/example/art-studio.git/ ',
  'https://github.com/example/art-studio?tab=readme-ov-file',
  'https://github.com/example/art-studio#readme',
  'https://www.github.com/example/art-studio.git/?tab=readme-ov-file#readme',
  'example/art-studio',
])('uses the owner and name in %s instead of the Advanced owner', async repo => {
  const request = vi.fn(async () => json({ permissions: { push: true } }))
  vi.stubGlobal('fetch', request)
  await expect(resolveGitHubLink({ ...settings, owner: 'old-org', repo })).resolves.toEqual(settings)
  expect(request).toHaveBeenCalledExactlyOnceWith(target, expect.any(Object))
})

it.each([
  'https://github.com.example.net/example/art-studio',
  'https://github.com/example/art-studio/tree/main',
  'https://github.com.example.net/example/art-studio?tab=readme-ov-file',
  'https://github.com/example/art-studio/tree/main#readme',
  'https://github.com/example/../art-studio',
  'example/.git',
])('rejects %s without contacting GitHub', async repo => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  await expect(resolveGitHubLink({ ...settings, repo })).rejects.toThrow(/the URL of the repository’s main page/)
  expect(request).not.toHaveBeenCalled()
})

it('uses an explicit organization owner without querying the personal account', async () => {
  const request = vi.fn(async () => json({ message: 'Not Found' }, 404))
  vi.stubGlobal('fetch', request)
  await expect(resolveGitHubLink({ ...settings, owner: 'example-org' })).rejects.toThrow(/not found on GitHub \(404\)/i)
  expect(request).toHaveBeenCalledExactlyOnceWith('https://api.github.com/repos/example-org/art-studio', expect.any(Object))
})

it('detects the personal account after the prior organization owner is cleared', async () => {
  const request = vi.fn(async (url: string) => {
    if (url.endsWith('/user')) return json({ login: 'personal' })
    return json({ permissions: { push: true } })
  })
  vi.stubGlobal('fetch', request)
  const previous = await resolveGitHubLink({ ...settings, owner: 'example-org' })
  const next = await resolveGitHubLink({ ...previous, owner: '', repo: 'personal-art' })
  expect(next).toMatchObject({ owner: 'personal', repo: 'personal-art' })
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/example-org/art-studio',
    'https://api.github.com/user',
    'https://api.github.com/repos/personal/personal-art',
  ])
})

it('falls back to a default name when a project.json file is corrupt instead of breaking the gallery', async () => {
  const get = vi.fn(async (url: string) => {
    const path = url.slice(target.length)
    switch (path) {
      case '': return json({ default_branch: 'main' })
      case '/git/ref/heads/main': return json({ object: { sha: 'head' } })
      case '/git/commits/head': return json({ tree: { sha: 'root' } })
      case '/git/trees/root': return json({ tree: [{ path: 'art', type: 'tree', sha: 'art' }] })
      case '/git/trees/art': return json({ tree: [{ path: id, type: 'tree', sha: 'project' }] })
      case '/contents/art/' + id + '/project.json?ref=head': return new Response('{broken json')
      case '/contents/art/' + id + '/preview.png?ref=head': return new Response('PNG')
      default: throw new Error('Unexpected request: ' + url)
    }
  })
  vi.stubGlobal('fetch', get)
  const gallery = await listArt(settings)
  expect(gallery).toEqual([{ id, revision: 'head', name: 'Project 00000000', width: undefined, height: undefined, thumbnail: 'data:image/png;base64,UE5H' }])
})

it('reports an actionable error when a repeat push hits a non-fast-forward conflict', async () => {
  const request = vi.fn(async (url: string) => {
    const path = url.slice(target.length)
    switch (path) {
      case '': return json({ default_branch: 'main' })
      case '/git/ref/heads/main': return json({ object: { sha: 'head' } })
      case '/git/commits/head': return json({ tree: { sha: 'root' } })
      case '/git/blobs': return json({ sha: 'blob' }, 201)
      case '/git/trees': return json({ sha: 'next' }, 201)
      case '/git/commits': return json({ sha: 'saved' }, 201)
      case '/git/refs/heads/main': return json({ message: 'Update is not a fast forward' }, 422)
      default: throw new Error('Unexpected request: ' + url)
    }
  })
  vi.stubGlobal('fetch', request)
  await expect(pushArt(settings, newProject('Drawing', 8, 8))).rejects.toThrow(/changed elsewhere.*Try Push again/i)
})
