import { afterEach, expect, it, vi } from 'vitest'
import worker from './index'

const pages = 'https://sejalbansod47-bansford.github.io'
const env = { GITHUB_APP_CLIENT_ID: 'test-app', GITHUB_APP_CLIENT_SECRET: 'synthetic-test-secret' }
const tokens = { access_token: 'test-access', expires_in: 28800, refresh_token: 'test-refresh', refresh_token_expires_in: 3600 }
const verifier = 'v'.repeat(64)
const invoke = (path: string, body: object, origin = pages, method = 'POST', settings: Parameters<typeof worker.fetch>[1] = env) => worker.fetch(new Request('https://worker.example' + path, {
  method, headers: { Origin: origin, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
}), settings)
afterEach(() => vi.unstubAllGlobals())

it('exchanges a PKCE grant with the fixed Pages callback and returns only session fields', async () => {
  const upstream = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ...tokens, ignored: 'hidden' }))
  vi.stubGlobal('fetch', upstream)
  const response = await invoke('/token', { code: 'test-code', code_verifier: verifier, redirect_uri: 'https://elsewhere.example/' })
  expect(response.status).toBe(200)
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe(pages)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual(tokens)
  const [url, init] = upstream.mock.calls[0]
  expect(url).toBe('https://github.com/login/oauth/access_token')
  expect(init.headers).toEqual({ Accept: 'application/json', 'User-Agent': 'sage-square-auth' })
  expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
    client_id: env.GITHUB_APP_CLIENT_ID, client_secret: env.GITHUB_APP_CLIENT_SECRET,
    code: 'test-code', code_verifier: verifier, redirect_uri: pages + '/sage-and-square/',
  })
})

it('sends a refresh grant and only exposes the allowlisted error code', async () => {
  const upstream = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ error: 'bad_refresh_token', error_description: 'private context' }))
  vi.stubGlobal('fetch', upstream)
  const response = await invoke('/refresh', { refresh_token: 'old-refresh' })
  expect(response.status).toBe(401)
  expect(await response.json()).toEqual({
    error: 'GitHub authorization is no longer valid. Sign in again.', github_error: 'bad_refresh_token',
  })
  const body = upstream.mock.calls[0][1].body as URLSearchParams
  expect(body.get('grant_type')).toBe('refresh_token')
  expect(body.get('refresh_token')).toBe('old-refresh')
})

it.each(['bad_verification_code', 'incorrect_client_credentials'])('handles the upstream %s code without exposing error descriptions', async code => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: code, error_description: 'private context' })))
  const response = await invoke('/token', { code: 'invalid-code', code_verifier: verifier })
  expect(response.status).toBe(401)
  expect(await response.json()).toEqual({
    error: 'GitHub authorization is no longer valid. Sign in again.',
    ...(code === 'bad_verification_code' ? { github_error: code } : {}),
  })
})

it('permits local preflight but rejects other origins and an exchange without PKCE', async () => {
  const upstream = vi.fn()
  vi.stubGlobal('fetch', upstream)
  const preflight = await invoke('/token', {}, 'http://localhost:5173', 'OPTIONS', { ...env, ALLOW_LOCALHOST: '1' })
  expect(preflight.status).toBe(204)
  expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173')
  expect((await invoke('/token', {}, 'http://localhost:5173', 'OPTIONS')).status).toBe(403)
  const crossOrigin = await invoke('/token', { code: 'test-code', code_verifier: verifier }, pages + '.other.example')
  expect(crossOrigin.status).toBe(403)
  expect(crossOrigin.headers.has('Access-Control-Allow-Origin')).toBe(false)
  expect((await invoke('/token', { code: 'test-code' })).status).toBe(400)
  expect(upstream).not.toHaveBeenCalled()
})
