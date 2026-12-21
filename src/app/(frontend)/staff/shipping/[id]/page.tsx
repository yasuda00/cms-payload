import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { shippingStates } from '@/shop/deliveryAddress'
import { contact, easyParcelConfig } from '@/staff/easyparcel'
import { malaysiaDate, parcelMeasurements, pickupEstimate, shippingOrder, updateShipping } from '@/staff/shipping'
import { shipmentLabelUrl } from '@/staff/shippingState'
import { ParcelEditor } from './parcelEditor'
import { PickupReview } from './pickupReview'
import { orderLines } from '@/staff/fulfillment'
import { staffSession } from '@/staff/session'

const messages: Record<string, string> = {
  adjusted: 'Actual parcels saved. Verify rates before booking.',
  invalidPlan: 'Assign every order item exactly once and enter valid sealed parcel measurements.',
  quoted: 'Rates updated. Choose a courier below to book.',
  pickupReview: 'Rates updated. Review the courier and total before booking.',
  reviewRequired: 'Review the delivery change or extra courier cost before booking.',
  arranged: 'Pickup booked for all parcels in this review.',
  partiallyBooked: 'Some parcels were booked. Check the unconfirmed references in EasyParcel before taking further action.',
  account: 'The paid plan or saved shipment does not match the configured EasyParcel account. Do not rebook.',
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
  const plan = order.shipping_plan
  const standard = plan?.deliveryTerms === 'standard'
  const packaged = current?.stage === 'packaged' ? current : null
  const revision = packaged?.revision ?? ''
  const actual = packaged?.actual ?? plan?.parcels
  const lines = orderLines(order.items)
  const planEnabled = plan?.account === config.account && (!current || (current.stage === 'packaged' &&
    current.account === config.account && current.parcels.length === actual?.length))
  const today = malaysiaDate()
  const draft = current?.stage === 'quoted' ? current.draft : undefined
  const receiver = draft?.receiver ?? (order.delivery_address ? contact(order.delivery_address) : null)
  const activeQuote = current?.stage === 'quoted' && current.account === config.account && current.expires > Date.now()
  const legacyLabel = current?.stage === 'booked' && current.account === config.account
    ? shipmentLabelUrl(current.result.labelUrl) : null
  const action = changeShipping.bind(null, order.id)
  const { result } = await searchParams
  const message = typeof result === 'string' && Object.hasOwn(messages, result) ? messages[result] : null
  const remaining = plan && actual ? actual.flatMap((item, index) => {
    const state = packaged?.parcels[index]
    if (state?.stage === 'booked' || state?.stage === 'submitting') return []
    return [{ index, parcel: state?.parcel ?? item.parcel, quote: state?.stage === 'quoted' ? state : null,
      original: (plan.parcels[index] ?? plan.parcels[0]).rate.service }]
  }) : []
  const pickupDate = packaged?.pickupDate
  const reviewActive = pickupDate && pickupDate >= today && remaining.every(p =>
    p.quote && p.quote.expires > Date.now() && p.quote.draft.rates.every(rate => rate.date === pickupDate))
  return <div className="catalog staff-portal">
    <Link href="/staff#fulfillment">Back to fulfillment</Link>
    <h1>Arrange shipping · Order #{order.id}</h1>
    <p>{live ? 'Live shipping. Booking charges the live EasyParcel account and creates a real shipment.' :
      'Sandbox only. Use sample contact details, not real customer information.'}</p>
    {message && <p role="status">{message}</p>}
    {plan ? <section>
      <h2>Paid shipping plan</h2>
      <p>{standard ? 'Standard delivery · ' : ''}{plan.parcels.length} estimated parcel(s). Requoting and booking do not charge the customer again.</p>
      {receiver && <p>Deliver to {receiver.name}, {receiver.address_1}{receiver.address_2 && `, ${receiver.address_2}`}, {receiver.postcode} {receiver.city}, {receiver.subdivision_code} · +60{receiver.phone_number}</p>}
      {!receiver && <p>No valid paid delivery address. Booking is blocked.</p>}
      {!planEnabled && <p>{messages.account}</p>}
      {planEnabled && receiver && !order.fulfilled_at && lines.length > 0 &&
        !packaged?.parcels.some(p => p?.stage === 'booked' || p?.stage === 'submitting') &&
        <ParcelEditor key={revision} action={action} revision={revision} lines={lines} />}
      {actual?.map((planned, index) => {
        const paidRate = plan.parcels[index]?.rate ?? plan.parcels[0].rate
        const state = current?.stage === 'packaged' ? current.parcels[index] : null
        const parcel = state?.parcel ?? planned.parcel

        const labelUrl = planEnabled && state?.stage === 'booked' ? shipmentLabelUrl(state.result.labelUrl) : null
        const target = <><input type="hidden" name="revision" value={revision} /><input type="hidden" name="parcel" value={index} /><input type="hidden" name="quote" value={state?.key ?? ''} /></>
        return <section key={index}>
          <h3>Parcel {index + 1} · {'carton' in planned ? String(planned.carton) : 'Actual parcel'}</h3>
          <p>{standard ? 'Suggested courier' : 'Original courier'}: {paidRate.name}</p>
          <p>{parcel.weight} kg · {parcel.length} × {parcel.width} × {parcel.height} cm</p>
          {state?.stage === 'booked' ? <>
            <p>Booked with {state.service} · EasyParcel order: {state.result.order} · Shipment: {state.result.shipment}</p>
            <p>Tracking number: {state.result.awb || 'Not assigned yet'}{state.result.status && ` · ${state.result.status}`}</p>
            <p>{labelUrl ? <a href={labelUrl} rel="noreferrer" target="_blank">Print label</a> : 'Label not ready'}</p>
            {planEnabled && <form action={action}>{target}<button name="command" value="refresh">Refresh label and tracking</button></form>}
          </> : state?.stage === 'submitting' ? <p>
            Booking not confirmed. Look up reference {state.key} in the matching EasyParcel account. Do not rebook this parcel.
          </p> : null}
        </section>
      })}
      {planEnabled && receiver && !order.fulfilled_at && remaining.length > 0 && <>
        <form key={revision} action={action} className="staff-form">
          <h3>{pickupDate ? 'Packed parcels' : 'Confirm packed parcels'}</h3>
          <p>Check each sealed parcel’s measurements before getting pickup rates. If you edit the measurements or date, review fresh rates before booking.</p>
          <input type="hidden" name="revision" value={revision} />
          <label>Pickup date <input name="date" type="date" min={today} defaultValue={pickupDate && pickupDate >= today ? pickupDate : today} required /></label>
          {remaining.map(({ index, parcel }) => <fieldset key={index}>
            <legend>Parcel {index + 1}</legend>
            {parcelMeasurements.map(key => <label key={key}>
              {key[0].toUpperCase() + key.slice(1)} ({key === 'weight' ? 'kg' : 'cm'})
              <input name={`${key}-${index}`} type="number" min="0.001" max="9999.999" step="0.001" defaultValue={parcel[key]} required />
            </label>)}
          </fieldset>)}
          <button name="command" value="quotePickup">Confirm packing and review rates</button>
        </form>
        {reviewActive ? <PickupReview key={revision} action={action} revision={revision} date={pickupDate}
          paid={plan.shippingAmount} live={live} standard={standard} committed={pickupEstimate(packaged?.parcels ?? [])}
          parcels={remaining.map(({ index, quote, original }) => ({ index, rates: quote!.draft.rates, original }))} /> :
          pickupDate && <p>Get fresh pickup rates before booking the remaining parcels.</p>}
      </>}
      {packaged?.parcels.length && packaged.parcels.every(parcel => parcel?.stage === 'booked') ?
        <p>Pickup booked for every parcel. Courier tracking confirms collection and delivery.</p> : null}
    </section> : current?.stage === 'packaged' ? <p>{messages.account}</p> : current?.stage === 'booked' ? <section>
      <h2>{current.service}</h2>
      <p>EasyParcel order: {current.result.order} · Shipment: {current.result.shipment}</p>
      <p>Tracking number: {current.result.awb || 'Not assigned yet'}{current.result.status && ` · ${current.result.status}`}</p>
      <p>{legacyLabel ? <a href={legacyLabel} rel="noreferrer" target="_blank">Print label</a> : 'Label not ready'}</p>
      {current.account === config.account && <form action={action}><button name="command" value="refresh">Refresh label and tracking</button></form>}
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