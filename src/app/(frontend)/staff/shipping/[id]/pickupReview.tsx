'use client'

import { useState } from 'react'
import { useFormStatus } from 'react-dom'
import type { Rate } from '@/staff/easyparcel'

function BookButton({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus()
  return <button name="command" value="bookPickup" disabled={!ready || pending}>{pending ? 'Booking pickup…' : 'Book pickup'}</button>
}

export function PickupReview({ action, revision, date, parcels, paid, live, committed, standard }: {
  action: (data: FormData) => Promise<void>; revision: string; date: string
  parcels: { index: number; rates: Rate[]; original: string }[]; paid: number; live: boolean; committed: number; standard: boolean
}) {
  const [choices, setChoices] = useState<Record<number, string>>({})
  const selected = parcels.map(p => p.rates.find(r => r.service === (choices[p.index] ?? p.original)))
  const ready = selected.every(Boolean)
  const total = selected.reduce((sum, rate) => sum + Math.round((rate?.price ?? 0) * 100), 0)
  const difference = committed + total - paid
  const changed = !standard && selected.some((rate, i) => rate && rate.service !== parcels[i].original)
  const money = (cents: number) => `RM ${(cents / 100).toFixed(2)}`
  return <form action={action} className="staff-form">
    <h3>Review pickup · {date}</h3>
    <input type="hidden" name="revision" value={revision} />
    {parcels.map(({ index, rates, original }) => rates.length ? <label key={index}>Parcel {index + 1} courier
      <select name={`service-${index}`} required value={choices[index] ?? (rates.some(rate => rate.service === original) ? original : '')}
        onChange={e => setChoices({ ...choices, [index]: e.target.value })}>
        <option value="" disabled>Choose a courier</option>
        {rates.map(rate => <option key={rate.service} value={rate.service}>{rate.name} · {money(Math.round(rate.price * 100))}</option>)}
      </select>
    </label> : <p key={index}>Parcel {index + 1}: no eligible courier. Try another pickup date.</p>)}
    <p aria-live="polite">{ready ? `Estimated courier cost for this booking: ${money(total)}.` : 'Select a courier for each parcel to see the total.'} {committed > 0 && `Already booked or awaiting confirmation: ${money(committed)}. `}Customer paid {money(paid)} for delivery; their total stays unchanged.</p>
    {ready && difference > 0 && <label><input type="checkbox" name="overrunApproved" value="yes" required /> I reviewed the store’s estimated extra cost of {money(difference)}.</label>}
    {changed && <label><input type="checkbox" name="deliveryChangeApproved" value="yes" required /> The shopper agreed to the change to their selected courier.</label>}
    {live && <p>Confirming charges the live EasyParcel account.</p>}
    <BookButton ready={ready} />
  </form>
}
