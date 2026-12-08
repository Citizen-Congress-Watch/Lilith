export function readAccessControlStrategy(
  value = process.env.ACCESS_CONTROL_STRATEGY
) {
  const strategy = value || 'cms'
  if (strategy !== 'cms' && strategy !== 'gql' && strategy !== 'preview') {
    throw new Error('ACCESS_CONTROL_STRATEGY must be cms, gql or preview')
  }
  return strategy
}

export const accessControlStrategy = readAccessControlStrategy()
export const isReadOnly = accessControlStrategy !== 'cms'

export function readPublicGraphqlOrigins(value = process.env.PUBLIC_GQL_ALLOWED_ORIGINS): string[] {
  if (!value?.trim()) return ['https://watchmoney.ccw.org.tw']
  const origins = value.split(',').map(origin => origin.trim())
  for (const origin of origins) {
    let parsed: URL
    try { parsed = new URL(origin) } catch { throw new Error('PUBLIC_GQL_ALLOWED_ORIGINS must contain exact HTTPS origins') }
    if (parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username || parsed.password)
      throw new Error('PUBLIC_GQL_ALLOWED_ORIGINS must contain exact HTTPS origins')
  }
  return [...new Set(origins)]
}

export function validateSessionSecret(secret: string | undefined): string {
  if (
    !secret ||
    secret.trim() !== secret ||
    secret.length < 32 ||
    new Set(secret).size < 8 ||
    /default|example|change.?me|session.?secret/i.test(secret)
  ) {
    throw new Error(
      'Set CMS_SESSION_SECRET to a new cryptographically random secret (at least 32 characters). Legacy SESSION_SECRET is not accepted.'
    )
  }
  return secret
}

export function readSessionMaxAge(value = process.env.SESSION_MAX_AGE): number {
  if (value === undefined) return 60 * 60 * 24
  const maxAge = Number(value)
  if (!Number.isSafeInteger(maxAge) || maxAge <= 0) {
    throw new Error('SESSION_MAX_AGE must be a positive integer in seconds')
  }
  return maxAge
}

export function readCmsOrigin(env = process.env): URL {
  if (!env.CMS_ORIGIN)
    throw new Error('Set CMS_ORIGIN to the canonical CMS origin')
  const origin = new URL(env.CMS_ORIGIN)
  const production = env.NODE_ENV === 'production' || env.NODE_ENV === 'prod'
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  if (
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== '/' ||
    (origin.protocol !== 'https:' &&
      !(origin.protocol === 'http:' && local && !production))
  )
    throw new Error(
      'CMS_ORIGIN must be an HTTPS origin (HTTP localhost is allowed in development)'
    )
  return origin
}
