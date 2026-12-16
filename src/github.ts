import { playbackFrames, type Project } from './art'
import { exportGIF, exportPiskel, exportPNG, importPiskel } from './formats'
import type { GitHubTokenSource, OAuthTokens } from './oauth'

export type GitHubSettings = { owner: string; repo: string; token: string; oauth?: OAuthTokens['oauth'] }
type GitHubConnection = GitHubSettings & { getToken?: GitHubTokenSource }
export type ArtRepository = { owner: string; repo: string }
export type GalleryItem = { id: string; revision: string; name: string; width?: number; height?: number; thumbnail: string }
export const repoKey = ({ owner, repo }: ArtRepository) => (owner + '/' + repo).toLowerCase()

export function chooseRepositoryKey(repositories: ArtRepository[], current: string, saved: ArtRepository) {
  const available = repositories.map(repoKey)
  const savedKey = repoKey(saved)
  if (available.includes(current)) return current
  return available.includes(savedKey) ? savedKey : ''
}

export function parseGitHubRepo(input: string) {
  const match = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([a-z\d-]+)\/([a-z\d_.-]+)\/?(?:[?#].*)?$/i.exec(input.trim())
  if (!match) return
  const [, owner, name] = match
  const repo = name.replace(/\.git$/i, '')
  if (repo && repo !== '.' && repo !== '..') return { owner, repo }
}

export function gitHubSetupLinks(repo: string, owner: string) {
  const repoParams = new URLSearchParams({ name: repo, visibility: 'private', description: 'Pixel art from Sage & Square' })
  const tokenParams = new URLSearchParams({
    name: 'Sage & Square art',
    description: 'Save pixel art from Sage & Square',
    expires_in: '90',
    contents: 'write',
  })
  if (/^[a-z\d-]+$/i.test(owner)) tokenParams.set('target_name', owner)
  return {
    createRepo: 'https://github.com/new?' + repoParams,
    createToken: 'https://github.com/settings/personal-access-tokens/new?' + tokenParams,
  }
}

function validateToken(token: string) {
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new Error('Enter a valid fine-grained token with no spaces or line breaks.')
  }
}

export function validateSettings({ owner, repo, token }: GitHubSettings, detectOwner = false) {
  if (owner.includes('/') || repo.includes('/')) {
    throw new Error('Enter just the GitHub owner and repository name, not a URL or owner/repo.')
  }
  if ((!/^[a-z\d-]+$/i.test(owner) && !(detectOwner && !owner)) || !/^[a-z\d_.-]+$/i.test(repo) || repo === '.' || repo === '..' || !token) {
    throw new Error('Enter a GitHub owner, repository and fine-grained token.')
  }
  validateToken(token)
}

function base64(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

function formatGitHubError(status: number, detail: string) {
  if (status === 401) return 'GitHub rejected your token (401). Check that it is valid and has not expired.'
  if (status === 403) return 'GitHub denied access (403). Grant this token Contents: Read and write for this repository.'
  if (status === 404) return 'Repository or file not found on GitHub (404). Check the owner, repository name, and token access.'
  if (status === 422 && /fast forward/i.test(detail)) return 'GitHub rejected the push because the repository changed elsewhere. Try Push again.'
  return 'GitHub ' + status + ': ' + detail
}

class GitHubError extends Error {
  constructor(readonly status: number, readonly detail: string) { super(formatGitHubError(status, detail)) }
}

type Tree = { sha: string; tree: { path: string; type: string; sha: string }[] }
type Head = { branch: string; revision: string; tree: string }
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')
const emptyRepo = (error: unknown) => error instanceof GitHubError && error.status === 409 && /empty/i.test(error.detail)

const apiOrigin = 'https://api.github.com'

function gitHubClient(target: string, token: string | GitHubTokenSource, signal?: AbortSignal) {
  async function request(path: string, method: string, data: unknown, accept: string, accessToken: string) {
    let response: Response
    try {
      response = await fetch(target + path, {
        method, signal, cache: 'no-store', redirect: 'error',
        headers: { Authorization: 'Bearer ' + accessToken, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: data === undefined ? undefined : JSON.stringify(data),
      })
    } catch (error) {
      if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
      throw new Error('Could not reach GitHub. Check your internet connection and try again.')
    }
    return response
  }
  async function send(path: string, method: string, data: unknown, accept: string) {
    const accessToken = typeof token === 'string' ? token : await token()
    let response = await request(path, method, data, accept, accessToken)
    if (response.status === 401 && typeof token === 'function' && !signal?.aborted) {
      response = await request(path, method, data, accept, await token(accessToken))
    }
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      throw new GitHubError(response.status, error.message || response.statusText)
    }
    return response
  }
  async function json<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
    return (await send(path, method, data, 'application/vnd.github+json')).json()
  }
  return { send, json }
}

function gitHub(settings: GitHubConnection, signal?: AbortSignal) {
  validateSettings(settings)
  const { send, json } = gitHubClient(apiOrigin + '/repos/' + settings.owner + '/' + settings.repo, settings.getToken ?? settings.token, signal)
  async function raw(path: string, revision: string) {
    return send('/contents/' + encodePath(path) + '?ref=' + encodeURIComponent(revision), 'GET', undefined, 'application/vnd.github.raw+json')
  }
  async function head(initialize = false): Promise<Head | undefined> {
    const { default_branch } = await json<{ default_branch: string }>('')
    const branch = encodePath(default_branch)
    async function ref() { return json<{ object: { sha: string } }>('/git/ref/heads/' + branch) }
    let parent
    try { parent = await ref() }
    catch (error) {
      if (!emptyRepo(error)) throw error
      if (!initialize) return undefined
      await json('/contents/.sage-and-square', 'PUT', {
        message: 'Initialize Sage & Square art repository',
        content: btoa('Sage & Square art repository\n'),
      })
      parent = await ref()
    }
    const revision = parent.object.sha
    const { tree } = await json<{ tree: { sha: string } }>('/git/commits/' + revision)
    return { branch, revision, tree: tree.sha }
  }
  return { head, json, raw }
}

export async function verifyLink(settings: GitHubConnection, signal?: AbortSignal) {
  const repo = await gitHub(settings, signal).json<{ default_branch?: string; permissions?: { push?: boolean } }>('')
  if (repo.permissions && repo.permissions.push === false) {
    throw new Error('This token has read-only access. Grant Contents: Read and write for this repository.')
  }
}

export async function listInstalledRepositories(token: string): Promise<ArtRepository[]> {
  const { json } = gitHubClient(apiOrigin, token)
  async function all<T>(path: string, key: string) {
    const items: T[] = []
    for (let page = 1; ; page++) {
      const response = await json<Record<string, T[]>>(path + '?per_page=100&page=' + page)
      items.push(...response[key])
      if (response[key].length < 100) return items
    }
  }
  const installs = await all<{ id: number }>('/user/installations', 'installations')
  const repositories = await Promise.all(installs.map(({ id }) =>
    all<{ name: string; owner: { login: string }; permissions?: { push?: boolean }; archived?: boolean }>(
      '/user/installations/' + id + '/repositories', 'repositories',
    )))
  return repositories.flat().filter(repo => !repo.archived && repo.permissions?.push !== false)
    .map(repo => ({ owner: repo.owner.login, repo: repo.name }))
    .sort((a, b) => (a.owner + '/' + a.repo).localeCompare(b.owner + '/' + b.repo))
}

export async function resolveGitHubLink(settings: GitHubSettings): Promise<GitHubSettings> {
  const parsed = parseGitHubRepo(settings.repo)
  if (parsed) settings = { ...settings, ...parsed }
  else if (settings.repo.includes('/')) {
    throw new Error('Enter a GitHub repository name, owner/repo, or the URL of the repository’s main page.')
  }
  validateSettings(settings, true)
  let owner = settings.owner
  if (!owner) {
    const account = await gitHubClient(apiOrigin, settings.token).json<{ login?: string }>('/user')
    if (!account.login) throw new Error('Could not detect your GitHub owner. Enter it under Advanced options.')
    owner = account.login
  }
  const link = { ...settings, owner }
  await verifyLink(link)
  return link
}

export async function listArt(settings: GitHubConnection, signal?: AbortSignal): Promise<GalleryItem[]> {
  const api = gitHub(settings, signal), head = await api.head()
  if (!head) return []
  const root = await api.json<Tree>('/git/trees/' + head.tree)
  const art = root.tree.find(entry => entry.path === 'art' && entry.type === 'tree')
  if (!art) return []
  const contents = await api.json<Tree>('/git/trees/' + art.sha)
  const entries = await Promise.all(contents.tree.filter(entry => entry.type === 'tree' && /^[a-f\d-]{36}$/i.test(entry.path)).map(async ({ path: id }) => {
    const folder = 'art/' + id + '/'
    const [metadata, preview] = await Promise.all([
      api.raw(folder + 'project.json', head.revision).then(response => response.json()).catch(error => {
        if (error instanceof SyntaxError || (error instanceof GitHubError && error.status === 404)) return {}
        throw error
      }),
      api.raw(folder + 'preview.png', head.revision).catch(error => {
        if (error instanceof GitHubError && error.status === 404) return undefined
        throw error
      }),
    ])
    if (!preview) return undefined
    const thumbnail = 'data:image/png;base64,' + base64(new Uint8Array(await preview.arrayBuffer()))
    return {
      id, revision: head.revision, thumbnail,
      name: typeof metadata?.name === 'string' ? metadata.name : 'Project ' + id.slice(0, 8),
      width: Number.isInteger(metadata?.width) ? metadata.width as number : undefined,
      height: Number.isInteger(metadata?.height) ? metadata.height as number : undefined,
    }
  }))
  return entries.filter(item => item !== undefined).sort((a, b) => a.name.localeCompare(b.name))
}

export async function openArt(settings: GitHubConnection, item: GalleryItem) {
  const response = await gitHub(settings).raw('art/' + item.id + '/project.piskel', item.revision)
  const project = await importPiskel(await response.text())
  return { ...project, id: item.id }
}

export async function pushArt(settings: GitHubConnection, project: Project) {
  const api = gitHub(settings)
  const files = {
    'preview.png': exportPNG(project, playbackFrames(project)[0], 1).split(',')[1],
    'animation.gif': base64(exportGIF(project)),
    'project.piskel': base64(new TextEncoder().encode(exportPiskel(project))),
    'project.json': base64(new TextEncoder().encode(JSON.stringify({ name: project.name, width: project.width, height: project.height }))),
  }
  const { branch, revision, tree: base_tree } = (await api.head(true))!
  const tree = await Promise.all(Object.entries(files).map(async ([name, content]) => {
    const { sha } = await api.json<{ sha: string }>('/git/blobs', 'POST', { encoding: 'base64', content })
    return { path: 'art/' + project.id + '/' + name, mode: '100644', type: 'blob', sha }
  }))
  const { sha: nextTree } = await api.json<{ sha: string }>('/git/trees', 'POST', { base_tree, tree })
  const url = 'https://github.com/' + settings.owner + '/' + settings.repo
  if (nextTree === base_tree) return { url: url + '/tree/' + branch + '/art', changed: false }
  const { sha } = await api.json<{ sha: string }>('/git/commits', 'POST', { message: 'Sage & Square: save ' + project.name, tree: nextTree, parents: [revision] })
  await api.json('/git/refs/heads/' + branch, 'PATCH', { sha, force: false })
  return { url: url + '/commit/' + sha, changed: true }
}
