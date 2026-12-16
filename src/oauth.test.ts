import { afterEach, expect, it, vi } from 'vitest'
import { createGitHubTokenSource, exchangeGitHubCode, gitHubAuthorizeUrl, takeGitHubCallback, type OAuthTokens } from './oauth'

const config = { clientId: 'test-app', worker: 'https://worker.example', callback: 'https://app.example/sage-and-square/', install: 'https://github.com/apps/test-app/installations/new' }
const tokens = { access_token: 'test-access', expires_in: 28800, refresh_token: 'test-refresh', refresh_token_expires_in: 3600 }
function memoryStorage() {
  const data = new Map<string, string>()
  return {
    setItem(key: string, value: string) { data.set(key, value) },
    getItem: (key: string) => data.get(key) ?? null,
    removeItem(key: string) { data.delete(key) },
  }
}
afterEach(() => vi.unstubAllGlobals())

it('uses state and PKCE, consumes a callback once, and strips OAuth parameters', async () => {
  const storage = memoryStorage(), replace = vi.fn()
  const url = new URL(await gitHubAuthorizeUrl(config, storage))
  expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
  expect(url.searchParams.get('redirect_uri')).toBe(config.callback)
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  expect(url.searchParams.get('code_challenge')).toHaveLength(43)
  const callback = new URL(config.callback + '?code=example&state=' + url.searchParams.get('state') + '&keep=1#gallery')
  const grant = takeGitHubCallback(new URL(callback), storage, replace)!
  const expected = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(grant.code_verifier)))
  expect(url.searchParams.get('code_challenge')).toBe(Buffer.from(expected).toString('base64url'))
  expect(replace).toHaveBeenCalledWith('/sage-and-square/?keep=1#gallery')
  expect(() => takeGitHubCallback(callback, storage, replace)).toThrow(/verify/)
  const upstream = vi.fn(async () => Response.json(tokens))
  vi.stubGlobal('fetch', upstream)
  expect((await exchangeGitHubCode(config, grant)).token).toBe(tokens.access_token)
  expect(upstream).toHaveBeenCalledWith(config.worker + '/token', expect.objectContaining({
    body: JSON.stringify({ code: 'example', code_verifier: grant.code_verifier }),
  }))
})

it('rejects a mismatched state and removes the authorization data from the URL', async () => {
  const storage = memoryStorage(), replace = vi.fn()
  await gitHubAuthorizeUrl(config, storage)
  expect(() => takeGitHubCallback(new URL(config.callback + '?code=example&state=wrong'), storage, replace)).toThrow(/verify/)
  expect(replace).toHaveBeenCalledWith('/sage-and-square/')
})

it('shares refresh before expiry, persists both replacements, and refreshes again after a 401', async () => {
  let stored: OAuthTokens = { token: 'old-access', oauth: { id: 'session', expiresAt: Date.now() + 30_000, refreshToken: 'old-refresh', refreshExpiresAt: Date.now() + 600_000 } }
  const upstream = vi.fn()
    .mockResolvedValueOnce(Response.json(tokens))
    .mockResolvedValueOnce(Response.json({ ...tokens, access_token: 'newest-access' }))
  vi.stubGlobal('fetch', upstream)
  const source = createGitHubTokenSource(config, stored, () => stored, next => { stored = next })
  expect(await Promise.all([source(), source()])).toEqual([tokens.access_token, tokens.access_token])
  expect(upstream).toHaveBeenCalledTimes(1)
  expect(stored.oauth.refreshToken).toBe(tokens.refresh_token)
  expect(await source('old-access')).toBe(tokens.access_token)
  expect(await source(tokens.access_token)).toBe('newest-access')
  expect(upstream).toHaveBeenLastCalledWith(config.worker + '/refresh', expect.objectContaining({
    body: JSON.stringify({ refresh_token: tokens.refresh_token }),
  }))
})
