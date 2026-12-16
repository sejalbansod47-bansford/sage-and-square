type Env = { GITHUB_APP_CLIENT_ID: string; GITHUB_APP_CLIENT_SECRET: string; ALLOW_LOCALHOST?: string }

const pages = 'https://sejalbansod47-bansford.github.io'
const oauthEndpoint = 'https://github.com/login/oauth/access_token'

function callbackFor(origin: string | null, allowLocalhost: boolean) {
  if (origin === pages) return pages + '/sage-and-square/'
  if (allowLocalhost && origin && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)) return origin + '/'
}

const validToken = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,1024}$/.test(value)

export default {
  async fetch(request: Request, env: Env) {
    const origin = request.headers.get('Origin')
    const callback = callbackFor(origin, env.ALLOW_LOCALHOST === '1')
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' })
    const error = (status: number, message: string) => Response.json({ error: message }, { status, headers })
    if (!origin || !callback) return error(403, 'Origin not allowed.')
    headers.set('Access-Control-Allow-Origin', origin)
    const path = new URL(request.url).pathname
    if (path !== '/token' && path !== '/refresh') return error(404, 'Not found.')
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
      headers.set('Access-Control-Allow-Headers', 'Content-Type')
      return new Response(null, { status: 204, headers })
    }
    if (request.method !== 'POST') return error(405, 'Method not allowed.')
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return error(415, 'Expected JSON.')
    }
    const data = await request.json().catch(() => null)
    if (!data || typeof data !== 'object') return error(400, 'Invalid request.')
    if (!env.GITHUB_APP_CLIENT_ID || !env.GITHUB_APP_CLIENT_SECRET) return error(503, 'GitHub sign-in is not configured.')
    const body = new URLSearchParams({ client_id: env.GITHUB_APP_CLIENT_ID, client_secret: env.GITHUB_APP_CLIENT_SECRET })
    if (path === '/token') {
      if (!validToken(data.code) || typeof data.code_verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(data.code_verifier)) {
        return error(400, 'Invalid GitHub authorization.')
      }
      body.set('code', data.code)
      body.set('code_verifier', data.code_verifier)
      body.set('redirect_uri', callback)
    } else {
      if (!validToken(data.refresh_token)) return error(400, 'Invalid GitHub session.')
      body.set('grant_type', 'refresh_token')
      body.set('refresh_token', data.refresh_token)
    }
    try {
      const response = await fetch(oauthEndpoint, {
        method: 'POST', headers: { Accept: 'application/json', 'User-Agent': 'sage-square-auth' }, body, redirect: 'error',
      })
      if (!response.ok) console.info(response.status)
      if (!response.ok) return error(502, 'Could not reach GitHub sign-in. Try again.')
      const result = await response.json()
      if (result?.error) {
        const githubError = result.error === 'bad_verification_code' || result.error === 'bad_refresh_token' ? result.error : undefined
        return Response.json({ error: 'GitHub authorization is no longer valid. Sign in again.', github_error: githubError }, { status: 401, headers })
      }
      const { access_token, expires_in, refresh_token, refresh_token_expires_in } = result
      if (!validToken(access_token) || !validToken(refresh_token) ||
          !Number.isSafeInteger(expires_in) || expires_in <= 0 ||
          !Number.isSafeInteger(refresh_token_expires_in) || refresh_token_expires_in <= 0) {
        return error(502, 'GitHub did not return an expiring session.')
      }
      return Response.json({ access_token, expires_in, refresh_token, refresh_token_expires_in }, { headers })
    } catch {
      return error(502, 'Could not reach GitHub sign-in. Try again.')
    }
  },
}
