import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import type { Payload } from 'payload'

export type EasyParcelPool = Payload['db']['pool']
type Auth = { mode: 'test' | 'live'; account: string; clientId: string; clientSecret: string; seed: string; secret: string }
type Row = { credentials: string | null; expires_at: Date | null }
type Tokens = { access: string; refresh: string }

export class EasyParcelOAuthError extends Error {
  constructor(readonly kind: 'oauth_storage' | 'oauth_network' | 'oauth_http' | 'oauth_response', readonly status?: number) {
    super('EasyParcel OAuth refresh failed')
  }
}

const object = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {}
const isToken = (value: unknown): value is string => typeof value === 'string' && /^[!-~]+$/.test(value)

async function exchange(auth: Auth, refresh: string) {
  const result = await fetch('https://api.easyparcel.com/oauth/token', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(`${auth.clientId}:${auth.clientSecret}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }),
  }).catch(() => { throw new EasyParcelOAuthError('oauth_network') })
  if (!result.ok) throw new EasyParcelOAuthError('oauth_http', result.status)
  const envelope = object(await result.json().catch(() => null))
  const { access_token, refresh_token, expires_in, token_type } = object(envelope.data ?? envelope)
  if (envelope.error || (envelope.status_code !== undefined && envelope.status_code !== 200) ||
      !isToken(access_token) || (refresh_token != null && !isToken(refresh_token)) ||
      typeof token_type !== 'string' || token_type.toLowerCase() !== 'bearer' ||
      typeof expires_in !== 'number' || !Number.isSafeInteger(expires_in) || expires_in <= 0 || expires_in > 86400 * 365) {
    throw new EasyParcelOAuthError('oauth_response', result.status)
  }
  return { tokens: { access: access_token, refresh: refresh_token ?? refresh }, expires: new Date(Date.now() + expires_in * 1000) }
}

export async function easyParcelAccessToken(pool: EasyParcelPool, auth: Auth, rejected?: string) {
  const derive = (label: string) => createHmac('sha256', auth.secret).update(label).digest()
  // Pin persisted state to this mode, account and bootstrap grant; a newly authorized grant starts a new row.
  const id = derive(JSON.stringify(['easyparcel-oauth-row-v1', auth.mode, auth.account, auth.clientId, auth.seed])).toString('hex')
  const key = derive('easyparcel-oauth-encryption-v1')
  const read = (row?: Row): Tokens | undefined => {
    if (!row?.credentials) return
    const data = Buffer.from(row.credentials, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    decipher.setAAD(Buffer.from(id))
    decipher.setAuthTag(data.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'))
  }
  const fresh = (row?: Row, tokens?: Tokens) => tokens && tokens.access !== rejected &&
    (row?.expires_at?.getTime() ?? 0) > Date.now() + 30_000
  const select = 'SELECT credentials, expires_at FROM easyparcel_oauth WHERE connection_key = $1'
  try {
    const { rows: [row] } = await pool.query<Row>(select, [id])
    const tokens = read(row)
    if (tokens && fresh(row, tokens)) return tokens.access
    const client = await pool.connect()
    let discard = false
    try {
      await client.query('BEGIN')
      await client.query("SET LOCAL lock_timeout = '7s'")
      // The transaction lock works with Neon transaction pooling and protects rotating tokens across instances.
      await client.query('INSERT INTO easyparcel_oauth (connection_key) VALUES ($1) ON CONFLICT DO NOTHING', [id])
      const { rows: [locked] } = await client.query<Row>(`${select} FOR UPDATE`, [id])
      const current = read(locked)
      let access = current?.access
      if (!fresh(locked, current)) {
        const next = await exchange(auth, current?.refresh ?? auth.seed)
        const iv = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', key, iv)
        cipher.setAAD(Buffer.from(id))
        const encrypted = Buffer.concat([cipher.update(JSON.stringify(next.tokens)), cipher.final()])
        await client.query('UPDATE easyparcel_oauth SET credentials = $2, expires_at = $3 WHERE connection_key = $1',
          [id, Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64'), next.expires])
        access = next.tokens.access
      }
      await client.query('COMMIT')
      return access!
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true })
      throw error
    } finally {
      client.release(discard)
    }
  } catch (error) {
    if (error instanceof EasyParcelOAuthError) throw error
    throw new EasyParcelOAuthError('oauth_storage')
  }
}
