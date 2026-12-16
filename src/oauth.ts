export type OAuthConfig = { clientId: string; worker: string; callback: string; install: string }
export type OAuthTokens = { token: string; oauth: { id: string; expiresAt: number; refreshToken: string; refreshExpiresAt: number } }
export type GitHubTokenSource = (rejectedToken?: string) => Promise<string>
type TransactionStorage = Pick<Storage, 'setItem' | 'getItem' | 'removeItem'>

const transactionKey = 'sage-square-github-oauth'
const signInError = 'Your GitHub sign-in expired. Open GitHub settings and sign in again.'
const randomValue = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')

export function oauthConfig(origin: string): OAuthConfig | undefined {
  const clientId = import.meta.env.VITE_GITHUB_APP_CLIENT_ID?.trim()
  const worker = import.meta.env.VITE_AUTH_WORKER_URL?.trim()
  const slug = import.meta.env.VITE_GITHUB_APP_SLUG?.trim() || 'sage-and-square-art'
  if (!clientId || !worker || !/^[a-z\d-]+$/.test(slug)) return
  return {
    clientId, worker: worker.replace(/\/+$/, ''), callback: new URL(import.meta.env.BASE_URL, origin).href,
    install: 'https://github.com/apps/' + slug + '/installations/new',
  }
}

export async function gitHubAuthorizeUrl(config: OAuthConfig, storage: TransactionStorage) {
  const state = randomValue(), verifier = randomValue()
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  storage.setItem(transactionKey, JSON.stringify({ state, verifier, expiresAt: Date.now() + 20 * 60 * 1000 }))
  const params = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.callback, state, code_challenge: challenge, code_challenge_method: 'S256',
  })
  return 'https://github.com/login/oauth/authorize?' + params
}

export function takeGitHubCallback(url: URL, storage: TransactionStorage, replace: (url: string) => void) {
  if (!url.searchParams.has('code') && !(url.searchParams.has('error') && url.searchParams.has('state'))) return
  const state = url.searchParams.get('state'), code = url.searchParams.get('code')
  for (const key of ['code', 'state', 'error', 'error_description', 'error_uri']) url.searchParams.delete(key)
  replace(url.pathname + url.search + url.hash)
  const saved = storage.getItem(transactionKey)
  storage.removeItem(transactionKey)
  const attempt = saved && JSON.parse(saved)
  if (!attempt || !state || attempt.state !== state || typeof attempt.verifier !== 'string' || !(attempt.expiresAt > Date.now())) {
    throw new Error('Could not verify this GitHub sign-in. Please try again.')
  }
  if (!code) throw new Error('GitHub sign-in was canceled.')
  return { code, code_verifier: attempt.verifier, id: state }
}

async function getTokens(config: OAuthConfig, path: string, body: object, id: string): Promise<OAuthTokens> {
  let response: Response
  try {
    response = await fetch(config.worker + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', cache: 'no-store',
    })
  } catch {
    throw new Error('Could not reach the GitHub sign-in service. Check your connection and try again.')
  }
  if (response.status === 401) throw new Error(signInError)
  if (!response.ok) throw new Error('GitHub sign-in is temporarily unavailable. Try again.')
  const { access_token, expires_in, refresh_token, refresh_token_expires_in } = await response.json()
  if (typeof access_token !== 'string' || !access_token || typeof refresh_token !== 'string' || !refresh_token ||
      !(expires_in > 0) || !(refresh_token_expires_in > 0)) throw new Error('GitHub did not return an expiring session.')
  const now = Date.now()
  return { token: access_token, oauth: { id, expiresAt: now + expires_in * 1000, refreshToken: refresh_token, refreshExpiresAt: now + refresh_token_expires_in * 1000 } }
}

export function exchangeGitHubCode(config: OAuthConfig, { id, ...grant }: { id: string; code: string; code_verifier: string }) {
  return getTokens(config, '/token', grant, id)
}

export function createGitHubTokenSource(
  config: OAuthConfig, initial: OAuthTokens,
  load: () => OAuthTokens | undefined, save: (next: OAuthTokens) => void,
): GitHubTokenSource {
  let pending: Promise<string> | undefined
  async function refresh(rejected?: string) {
    const current = load()
    if (!current || current.oauth.id !== initial.oauth.id) throw new Error(signInError)
    if (current.token !== rejected && current.oauth.expiresAt > Date.now() + 60_000) return current.token
    if (current.oauth.refreshExpiresAt <= Date.now()) throw new Error(signInError)
    const next = await getTokens(config, '/refresh', { refresh_token: current.oauth.refreshToken }, current.oauth.id)
    if (load()?.oauth.id !== current.oauth.id) throw new Error(signInError)
    save(next)
    return next.token
  }
  async function queuedRefresh(rejected?: string) {
    return globalThis.navigator?.locks ? navigator.locks.request(transactionKey, () => refresh(rejected)) : refresh(rejected)
  }
  return rejected => {
    const current = load()
    if (!current || current.oauth.id !== initial.oauth.id) return Promise.reject(new Error(signInError))
    if (current.token !== rejected && current.oauth.expiresAt > Date.now() + 60_000) return Promise.resolve(current.token)
    return pending ??= queuedRefresh(rejected).finally(() => { pending = undefined })
  }
}
