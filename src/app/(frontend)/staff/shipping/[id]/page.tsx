import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { shippingStates } from '@/shop/deliveryAddress'
import { contact, easyParcelConfig } from '@/staff/easyparcel'
import { malaysiaDate, shippingOrder, updateShipping } from '@/staff/shipping'
import { staffSession } from '@/staff/session'

const messages: Record<string, string> = {
  quoted: 'Rates updated. Choose a courier below to book.',
  invalid: 'Check the recipient, parcel measurements, and pickup date.',
  stale: 'This request is no longer current. Reload and review the order before trying again.',
  error: 'EasyParcel is unavailable or rejected the request.',
  booked: 'Shipment booked.',
  refreshed: 'Tracking updated.',
  unconfirmed: 'Booking was not confirmed. Check the matching EasyParcel account before taking further action.',
}

async function changeShipping(id: number, form: FormData) {
  'use server'
  const { payload, user } = await staffSession()
  if (!user) redirect('/staff')
  const result = await updateShipping(payload, user, id, form).catch(() => 'error')
  redirect(`/staff/shipping/${id}?result=${result}`)
}

export default async function ShippingPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ result?: string }>
}) {
  const { payload, user } = await staffSession()
  if (!user) redirect('/staff')
  const { id } = await params
  const config = easyParcelConfig()
  if (!config) notFound()
  const order = /^\d+$/.test(id) && await shippingOrder(payload, user, Number(id), config.mode)
  if (!order) notFound()
  const live = config.mode === 'live'
  const current = order.easy_parcel
  const draft = current?.stage === 'quoted' ? current.draft : undefined
  const receiver = draft?.receiver ?? (order.delivery_address ? contact(order.delivery_address) : null)
  const activeQuote = current?.stage === 'quoted' && current.account === config.account && current.expires > Date.now()
  const action = changeShipping.bind(null, order.id)
  const { result } = await searchParams
  const message = typeof result === 'string' && Object.hasOwn(messages, result) ? messages[result] : null
  return <div className="catalog staff-portal">
    <Link href="/staff#fulfillment">Back to fulfillment</Link>
    <h1>EasyParcel shipping · Order #{order.id}</h1>
    <p>{live ? 'Live shipping. Booking charges the live EasyParcel account and creates a real shipment.' :
      'Sandbox only. Use sample contact details, not real customer information.'}</p>
    {message && <p role="status">{message}</p>}
    {current?.stage === 'booked' ? <section>
      <h2>{current.service}</h2>
      <p>EasyParcel order: {current.result.order} · Shipment: {current.result.shipment}</p>
      <p>Tracking number: {current.result.awb || 'Not assigned yet'}{current.result.status && ` · ${current.result.status}`}</p>
      {current.account === config.account && <form action={action}><button name="command" value="refresh">Refresh tracking</button></form>}
    </section> : current?.stage === 'submitting' ? <p>
      A booking was started. Verify the result in the EasyParcel {live ? 'live' : 'sandbox'} account using reference {current.key}. Do not rebook.
    </p> : order.fulfilled_at ? <p>This order is already fulfilled.</p> : <>
      {activeQuote && <section>
        <h2>Courier quotes</h2>
        <p>Pickup from {draft?.sender.postcode}. Prices are estimates; booking uses {live ? 'live' : 'sandbox'} credit.</p>
        {draft && <p>Deliver to {draft.receiver.name}, {draft.receiver.address_1}{draft.receiver.address_2 &&
          `, ${draft.receiver.address_2}`}, {draft.receiver.postcode} {draft.receiver.city}, {' '}
          {shippingStates.find(state => state.code === draft.receiver.subdivision_code)?.name} · +60{draft.receiver.phone_number}</p>}
        {draft?.rates.length ? <form action={action} className="staff-form">
          <input type="hidden" name="quote" value={current.key} />
          <label>Courier <select name="service" required defaultValue="">
            <option value="" disabled>Choose a courier</option>
            {draft.rates.map(rate => <option key={rate.service} value={rate.service}>{rate.name} · RM {rate.price.toFixed(2)} · {rate.date}</option>)}
          </select></label>
          <button name="command" value="book">Book {live ? 'live' : 'sandbox'} shipment</button>
        </form> : <p>No eligible pickup service for these details and date.</p>}
      </section>}
      <section>
        <h2>Get courier rates</h2>
        {order.delivery_address && !draft && <p>Recipient details are filled from checkout. Verify them before booking.</p>}
        <form action={action} className="staff-form">
          <label>Recipient name <input name="name" maxLength={100} defaultValue={receiver?.name} required /></label>
          <label>Malaysian phone (without +60 or leading 0) <input name="phone" type="tel" maxLength={10} defaultValue={receiver?.phone_number} required /></label>
          <label>Address line 1 <input name="address" maxLength={100} defaultValue={receiver?.address_1} required /></label>
          <label>Address line 2 <input name="address2" maxLength={100} defaultValue={receiver?.address_2} /></label>
          <label>City <input name="city" maxLength={100} defaultValue={receiver?.city} required /></label>
          <label>Postcode <input name="postcode" inputMode="numeric" pattern="[0-9]{5}" defaultValue={receiver?.postcode} required /></label>
          <label>State <select name="state" defaultValue={receiver?.subdivision_code ?? ''} required>
            <option value="" disabled>Choose a state</option>
            {shippingStates.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </select></label>
          <label>Pickup date <input name="date" type="date" min={malaysiaDate()} defaultValue={draft?.rates[0]?.date} required /></label>
          {(['weight', 'length', 'width', 'height'] as const).map(key => <label key={key}>
            {key[0].toUpperCase() + key.slice(1)} ({key === 'weight' ? 'kg' : 'cm'})
            <input name={key} type="number" min="0.01" max="9999.99" step="0.01" defaultValue={draft?.parcel[key]} required />
          </label>)}
          <button name="command" value="quote">Get rates</button>
        </form>
      </section>
    </>}
  </div>
}
