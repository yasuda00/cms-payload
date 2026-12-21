import { MAX_LINES, MAX_QUANTITY } from './cart'

export type PackingUnit = {
  productId: number
  variantId: string | null
  name: string
  quantity: number
  unitAmount: number
  spec: unknown
}

export type PackedParcel = {
  carton: string
  parcel: { weight: number; length: number; width: number; height: number }
  value: number
  content: string
}

type Dimensions = [length: number, width: number, height: number]
type Carton = { name: string; inner: Dimensions; outer: Dimensions; tare: number; max: number }
type Item = { name: string; amount: number; weight: number; rotations: Dimensions[] }
type Row = { lengthLeft: number; width: number }

export const MAX_CARTONS = 32
const SCALE = 1000
const AXES = [[0, 1, 2], [1, 0, 2], [0, 2, 1], [2, 0, 1], [1, 2, 0], [2, 1, 0]] as const

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

// Integer ticks prevent decimal sums from rounding across a fit or weight boundary.
function measure(value: unknown): number | null {
  if (typeof value !== 'number' || value <= 0) return null
  const ticks = Math.round(value * SCALE)
  return ticks > 0 && ticks <= Number.MAX_SAFE_INTEGER / 2 && ticks / SCALE === value ? ticks : null
}

function dimensions(data: Record<string, unknown> | null): Dimensions | null {
  const length = measure(data?.length)
  const width = measure(data?.width)
  const height = measure(data?.height)
  return length && width && height ? [length, width, height] : null
}

function parseSpec(value: unknown) {
  const data = record(value)
  const size = dimensions(data)
  const weight = measure(data?.weight)
  return size && weight ? { size, weight } : null
}

export function isPackingSpec(value: unknown): boolean {
  return parseSpec(value) !== null
}

function parseCarton(value: unknown): Carton | null {
  const data = record(value)
  const name = data?.name
  const inner = dimensions(record(data?.inner)) ?? dimensions({ length: data?.innerLength, width: data?.innerWidth, height: data?.innerHeight })
  const outer = dimensions(record(data?.outer)) ?? dimensions({ length: data?.outerLength, width: data?.outerWidth, height: data?.outerHeight })
  const tare = measure(data?.tareWeight)
  const max = measure(data?.maxWeight)
  if (typeof name !== 'string' || !name || name.trim() !== name || !inner || !outer || !tare ||
      !max || max <= tare || inner.some((side, i) => side > outer[i])) return null
  return { name, inner, outer, tare, max }
}

export const isShippingCarton = (value: unknown) => parseCarton(value) !== null

function fillCarton(carton: Carton, items: Item[]) {
  const [length, width, height] = carton.inner
  const packed: Item[] = []
  const remaining: Item[] = []
  const rows: Row[] = []
  let widthLeft = width
  let weight = carton.tare
  // shortcut: floor rows only; use a load-bearing layout if stacking is needed.
  for (const item of items) {
    if (item.weight <= carton.max - weight) {
      const row = rows.find(row => item.rotations.some(([l, w, h]) =>
        l <= row.lengthLeft && w <= row.width && h <= height))
      const rotation = row
        ? item.rotations.find(([l, w, h]) => l <= row.lengthLeft && w <= row.width && h <= height)
        : item.rotations.find(([l, w, h]) => l <= length && w <= widthLeft && h <= height)
      if (rotation) {
        const [l, w] = rotation
        if (row) row.lengthLeft -= l
        else {
          rows.push({ lengthLeft: length - l, width: w })
          widthLeft -= w
        }
        packed.push(item)
        weight += item.weight
        continue
      }
    }
    remaining.push(item)
  }
  return { carton, packed, remaining, weight }
}

export function packOrder(units: PackingUnit[], cartons: unknown): PackedParcel[] | null {
  if (!Array.isArray(units) || !units.length || units.length > MAX_LINES ||
      !Array.isArray(cartons) || !cartons.length || cartons.length > MAX_CARTONS) return null

  const boxes: Carton[] = []
  const names = new Set<string>()
  for (const input of cartons) {
    const carton = parseCarton(input)
    if (!carton || names.has(carton.name)) return null
    boxes.push(carton)
    names.add(carton.name)
  }

  const volume = (box: Carton) => box.outer[0] * box.outer[1] * box.outer[2]
  boxes.sort((a, b) => volume(a) - volume(b) || a.tare - b.tare || (a.name < b.name ? -1 : 1))
  let orderValue = 0
  let items: Item[] = []
  for (const unit of units) {
    if (!unit || !Number.isSafeInteger(unit.quantity) || unit.quantity < 1 || unit.quantity > MAX_QUANTITY ||
        !Number.isSafeInteger(unit.unitAmount) || unit.unitAmount < 0 ||
        typeof unit.name !== 'string' || !unit.name.trim()) return null
    const spec = parseSpec(unit.spec)
    if (!spec) return null
    orderValue += unit.quantity * unit.unitAmount
    if (!Number.isSafeInteger(orderValue)) return null
    const rotations = AXES.map(([l, w, h]): Dimensions => [spec.size[l], spec.size[w], spec.size[h]])
    const item = { name: unit.name.trim(), amount: unit.unitAmount, weight: spec.weight, rotations }
    for (let i = 0; i < unit.quantity; i++) items.push(item)
  }
  items.sort((a, b) => Math.max(...b.rotations[0]) - Math.max(...a.rotations[0]) || b.weight - a.weight)

  const parcels: PackedParcel[] = []
  while (items.length) {
    let best: ReturnType<typeof fillCarton> | undefined
    for (const box of boxes) {
      const fit = fillCarton(box, items)
      if (!best || fit.packed.length > best.packed.length) best = fit
      if (!fit.remaining.length) break
    }
    if (!best?.packed.length) return null
    const { carton, packed, remaining, weight } = best
    const [length, width, height] = carton.outer
    const contents = new Map<string, number>()
    let value = 0
    for (const item of packed) {
      contents.set(item.name, (contents.get(item.name) ?? 0) + 1)
      value += item.amount
    }
    parcels.push({
      carton: carton.name,
      parcel: { weight: weight / SCALE, length: length / SCALE, width: width / SCALE, height: height / SCALE },
      value: value / 100,
      content: [...contents].map(([name, count]) => `${count} × ${name}`).join(', '),
    })
    items = remaining
  }
  return parcels
}