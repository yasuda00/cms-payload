import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { cartonMeasurements } from '@/collections/ShippingCartons'
import { canFulfill } from '@/staff/fulfillment'
import { staffSession } from '@/staff/session'
import type { ShippingCarton } from '@/payload-types'

async function saveCarton(form: FormData) {
  'use server'
  const { payload, user } = await staffSession()
  if (!canFulfill(user) || !user) notFound()
  const id = form.get('id')
  const name = form.get('name')
  if (typeof name !== 'string' || (id !== null && (typeof id !== 'string' || !/^[1-9]\d{0,9}$/.test(id)))) notFound()
  const data = { name: name.trim(), active: form.get('active') === 'on',
    ...Object.fromEntries(cartonMeasurements.map(key => [key, Number(form.get(key))])) } as Omit<ShippingCarton, 'id' | 'createdAt' | 'updatedAt'>
  const access = { collection: 'shipping-cartons', user, overrideAccess: false, data } as const
  try {
    if (id) await payload.update({ ...access, id: Number(id) })
    else await payload.create(access)
  } catch { redirect('/staff/cartons?result=invalid') }
  redirect('/staff/cartons?result=saved')
}

function CartonForm({ carton }: { carton?: ShippingCarton }) {
  return <form action={saveCarton} className="staff-form">
    {carton && <input type="hidden" name="id" value={carton.id} />}
    <label>Name <input required name="name" maxLength={100} defaultValue={carton?.name} /></label>
    {cartonMeasurements.map(key => <label key={key}>{key.replace(/[A-Z]/g, match => ` ${match.toLowerCase()}`)} ({key.endsWith('Weight') ? 'kg' : 'cm'})
      <input required name={key} type="number" min="0.001" max="9999.999" step="0.001" defaultValue={carton?.[key]} />
    </label>)}
    <label><input name="active" type="checkbox" defaultChecked={carton?.active ?? true} /> Active at checkout</label>
    <button>{carton ? 'Save carton' : 'Add carton'}</button>
  </form>
}

export default async function CartonsPage({ searchParams }: { searchParams: Promise<{ result?: string; page?: string }> }) {
  const { payload, user } = await staffSession()
  if (!user) redirect('/staff')
  if (!canFulfill(user)) notFound()
  const { result, page } = await searchParams
  const docs = await payload.find({ collection: 'shipping-cartons', user, overrideAccess: false, sort: 'name',
    page: page && /^\d{1,5}$/.test(page) ? Math.max(1, Number(page)) : 1, limit: 20 })
  return <section className="catalog staff-portal">
    <Link href="/staff#fulfillment">Back to fulfillment</Link>
    <h1>Shipping cartons</h1>
    {result === 'saved' && <p role="status">Carton saved.</p>}
    {result === 'invalid' && <p role="alert">Carton not saved. Check the name is unique, the outer dimensions are at least as large as the inner dimensions, and the maximum weight exceeds the empty weight.</p>}
    <details><summary>Add a carton</summary><CartonForm /></details>
    {docs.docs.map(carton => <details key={carton.id}>
      <summary>{carton.name}{!carton.active && ' (retired)'}</summary><CartonForm carton={carton} />
    </details>)}
    {docs.prevPage && <Link href={`/staff/cartons?page=${docs.prevPage}`}>Previous cartons</Link>}
    {docs.nextPage && <Link href={`/staff/cartons?page=${docs.nextPage}`}>Next cartons</Link>}
  </section>
}
