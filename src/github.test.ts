import { afterEach, expect, it, vi } from 'vitest'
import { newProject } from './art'
import { listArt, openArt, pushArt } from './github'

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
