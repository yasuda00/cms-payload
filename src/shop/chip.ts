import { createPublicKey, verify } from 'node:crypto'

const CHIP_ORIGIN = 'https://gate.chip-in.asia'
export const isChipId = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)

export function chipConfig() {
  const { SHOP_URL, CHIP_TEST_SECRET_KEY, CHIP_BRAND_ID, CHIP_PUBLIC_KEY } = process.env
  if (!CHIP_TEST_SECRET_KEY || !isChipId(CHIP_BRAND_ID) || !CHIP_PUBLIC_KEY || !SHOP_URL) return null
  const url = URL.parse(SHOP_URL)
  if (!url || url.protocol !== 'https:' || ![url.origin, `${url.origin}/`].includes(SHOP_URL)) return null
  if (url.port) return null
  try {
    const publicKey = createPublicKey(CHIP_PUBLIC_KEY.replaceAll('\\n', '\n'))
    if (publicKey.asymmetricKeyType !== 'rsa') return null
    return { secret: CHIP_TEST_SECRET_KEY, brandId: CHIP_BRAND_ID, publicKey, origin: url.origin }
  } catch { return null }
}

export type ChipConfig = NonNullable<ReturnType<typeof chipConfig>>

export function verifyChipSignature(body: Buffer, signature: string, publicKey: ChipConfig['publicKey']) {
  try {
    return verify('RSA-SHA256', body, publicKey, Buffer.from(signature, 'base64'))
  } catch { return false }
}

export async function chipRequest(config: ChipConfig, path: string, body?: object) {
  const response = await fetch(`${CHIP_ORIGIN}/api/v1${path}`, {
    headers: { Authorization: `Bearer ${config.secret}`, 'Content-Type': 'application/json' },
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error('CHIP request failed')
  return response.json()
}

export function matchesChipPurchase(value: unknown, brandId: string, amount: number, reference: string) {
  const purchase = value as { id?: unknown; brand_id?: string; is_test?: boolean; reference?: string;
    purchase?: { total?: number; currency?: string } } | null
  return purchase?.is_test === true && isChipId(purchase.id) && purchase.brand_id === brandId &&
    purchase.reference === reference && purchase.purchase?.total === amount && purchase.purchase.currency === 'MYR'
}

export function chipCheckoutUrl(value: unknown) {
  const url = typeof value === 'string' ? URL.parse(value) : null
  return url?.origin === CHIP_ORIGIN && !url.username && !url.password && url.pathname.startsWith('/p/')
    ? url.href : null
}
