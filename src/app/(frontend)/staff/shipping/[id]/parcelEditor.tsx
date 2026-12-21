'use client'

import { useState } from 'react'
import { MAX_SHIPMENT_PARCELS } from '@/staff/parcelAssignments'

const measurements = ['weight', 'length', 'width', 'height'] as const

export function ParcelEditor({ action, revision, lines }: {
  action: (data: FormData) => Promise<void>; revision: string; lines: { name: string; quantity: number }[]
}) {
  const [count, setCount] = useState(1)
  return <details>
    <summary>Change shipment parcels</summary>
    <p>Enter the sealed measurements and assign every item to a parcel. Saving clears previous courier quotes but does not change what the customer paid.</p>
    <form className="staff-form" action={async data => {
      const parcels = Array.from({ length: count }, (_, i) => ({
        ...Object.fromEntries(measurements.map(key => [key, Number(data.get(`${i}-${key}`))])),
        quantities: lines.map((_, j) => Number(data.get(`${i}-item-${j}`))),
      }))
      const request = new FormData()
      request.set('command', 'adjust')
      request.set('revision', revision)
      request.set('assignments', JSON.stringify(parcels))
      await action(request)
    }}>
      <label>Number of parcels <select value={count} onChange={event => setCount(Number(event.target.value))}>
        {Array.from({ length: Math.min(MAX_SHIPMENT_PARCELS, lines.reduce((sum, line) => sum + line.quantity, 0)) }, (_, i) =>
          <option key={i} value={i + 1}>{i + 1}</option>)}
      </select></label>
      {Array.from({ length: count }, (_, i) => <fieldset key={i} className="staff-form">
        <legend>Parcel {i + 1}</legend>
        {measurements.map(key => <label key={key}>{key} ({key === 'weight' ? 'kg' : 'cm'})
          <input name={`${i}-${key}`} type="number" min="0.001" max="9999.999" step="0.001" required />
        </label>)}
        {lines.map((line, j) => <label key={j}>{line.name} (of {line.quantity})
          <input name={`${i}-item-${j}`} type="number" min="0" max={line.quantity} step="1" defaultValue={i === 0 ? line.quantity : 0} required />
        </label>)}
      </fieldset>)}
      <button type="submit">Save actual parcels</button>
    </form>
  </details>
}
