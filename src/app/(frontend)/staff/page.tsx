import Link from 'next/link'

import { canReview } from '@/collections/Staff'
import { departments } from '@/collections/Users'
import type { StaffRequest } from '@/payload-types'
import { fulfillmentQueue, orderLines, shippingQueue, shippingQueues, type ShippingQueue } from '@/staff/fulfillment'
import { easyParcelConfig } from '@/staff/easyparcel'
import { staffSession } from '@/staff/session'
import { decideRequest, markOrderFulfilled, submitRequest } from './actions'
import { StaffAuthForm } from './authForm'

export const metadata = { title: 'Staff portal', robots: { index: false, follow: false } }

const messages = {
  submitted: 'Request submitted.',
  invalid: 'Choose a department and enter a valid title and description.',
  reviewed: 'Decision recorded.',
  'not-reviewed': 'No decision recorded. The request is no longer pending or you cannot review it.',
  fulfilled: 'Order marked fulfilled.',
  'not-fulfilled': 'Order was not changed. It may already be fulfilled or unavailable to you.',
}

function pageNumber(value: unknown) {
  const n = typeof value === 'string' ? Number(value) : 1
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : 1
}

function Requests({ docs, review = false }: { docs: StaffRequest[]; review?: boolean }) {
  if (!docs.length) return <p>{review ? 'No pending requests to review.' : 'You have no requests on this page.'}</p>
  return <ul className="staff-list">{docs.map(request => (
    <li key={request.id}>
      <h3>{request.title}</h3>
      <p>Request #{request.id} · {request.department} · <strong>{request.status}</strong></p>
      <p className="staff-text">{request.details}</p>
      {review && <form action={decideRequest} className="cart-actions" aria-label={`Decide request ${request.id}`}>
        <input type="hidden" name="id" value={request.id} />
        <button name="decision" value="approved">Approve</button>
        <button name="decision" value="declined">Decline</button>
      </form>}
    </li>
  ))}</ul>
}

function Pages({ label, previous, next, href }: {
  label: string
  previous?: number | null
  next?: number | null
  href: (page: number) => string
}) {
  return (previous || next) ? <nav aria-label={label}>
    {previous && <Link href={href(previous)}>Previous</Link>}
    {next && <Link href={href(next)}>Next</Link>}
  </nav> : null
}

export default async function StaffPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { payload, user } = await staffSession()
  if (!user) return <div className="catalog staff-portal">
    <Link href="/">Back to shop</Link>
    <h1>Staff portal</h1>
    <p>Sign in with your staff account.</p>
    <StaffAuthForm />
  </div>

  const params = await searchParams
  const policyPage = pageNumber(params.policies)
  const myPage = pageNumber(params.mine)
  const queuePage = pageNumber(params.queue)
  const fulfillmentPage = pageNumber(params.fulfillment)
  const shipping = easyParcelConfig()
  const fulfillmentMode = shipping?.mode === 'live' ? 'live' : 'test'
  const shippingTab = typeof params.shipping === 'string' && Object.hasOwn(shippingQueues, params.shipping)
    ? params.shipping as ShippingQueue : 'pack'
  const message = Object.entries(messages).find(([key]) => key === params.result)?.[1]
  const reviewer = canReview(user)
  const access = { user, overrideAccess: false, depth: 0 } as const
  const [policies, own, queue, fulfillment] = await Promise.all([
    payload.find({ ...access, collection: 'staff-policies', sort: ['title', 'id'], limit: 10, page: policyPage }),
    payload.find({ ...access, collection: 'staff-requests', sort: ['-createdAt', '-id'], limit: 10, page: myPage,
      where: { requester: { equals: user.id } } }),
    reviewer ? payload.find({ ...access, collection: 'staff-requests', sort: ['createdAt', 'id'], limit: 10, page: queuePage,
      where: { status: { equals: 'pending' }, requester: { not_equals: user.id } } }) : null,
    shipping ? shippingQueue(payload, user, fulfillmentMode, shippingTab, fulfillmentPage) : fulfillmentQueue(payload, user, fulfillmentPage),
  ])
  const href = (key: 'policies' | 'mine' | 'queue' | 'fulfillment', page: number, anchor: string) =>
    `/staff?${new URLSearchParams({ policies: String(policyPage), mine: String(myPage), queue: String(queuePage), fulfillment: String(fulfillmentPage), shipping: shippingTab, [key]: String(page) })}#${anchor}`

  return <div className="catalog staff-portal">
    <header>
      <Link href="/">Back to shop</Link>
      <h1>Staff portal</h1>
      <StaffAuthForm signedIn />
    </header>
    <nav aria-label="Staff portal sections">
      <a href="#policies">Shared policies</a>
      <a href="#new-request">New request</a>
      <a href="#my-requests">My requests</a>
      {queue && <a href="#review-queue">Review queue</a>}
      {fulfillment && <a href="#fulfillment">Order fulfillment</a>}
    </nav>
    {message && <p role="status">{message}</p>}
    <section id="policies">
      <h2>Shared policies</h2>
      {policies.docs.length ? <ul className="staff-list">{policies.docs.map(policy => <li key={policy.id}>
        <h3>{policy.title}</h3><p className="staff-text">{policy.body}</p>
      </li>)}</ul> : <p>No policies on this page.</p>}
      <Pages label="Policy pages" previous={policies.prevPage} next={policies.nextPage} href={page => href('policies', page, 'policies')} />
    </section>
    <section id="new-request">
      <h2>New request</h2>
      <form action={submitRequest} className="staff-form">
        <label>Department <select name="department" defaultValue="" required>
          <option value="" disabled>Select a department</option>
          {departments.map(department => <option key={department}>{department}</option>)}
        </select></label>
        <label>Title <input name="title" maxLength={160} required /></label>
        <label>Details <textarea name="details" rows={4} maxLength={5000} required /></label>
        <button>Submit request</button>
      </form>
    </section>
    <section id="my-requests">
      <h2>My requests</h2>
      <Requests docs={own.docs} />
      <Pages label="My request pages" previous={own.prevPage} next={own.nextPage} href={page => href('mine', page, 'my-requests')} />
    </section>
    {queue && <section id="review-queue">
      <h2>Review queue</h2>
      <Requests docs={queue.docs} review />
      <Pages label="Review queue pages" previous={queue.prevPage} next={queue.nextPage} href={page => href('queue', page, 'review-queue')} />
    </section>}
    {fulfillment && <section id="fulfillment">
      <h2>Order fulfillment</h2>
      <p><Link href="/staff/cartons">Manage shipping cartons</Link></p>
      <p>{fulfillmentMode === 'live' ? 'Live orders only.' : 'Test orders only.'}</p>
      {shipping && <nav aria-label="Shipping queues">{Object.entries(shippingQueues).map(([key, label]) =>
        <Link key={key} href={`/staff?shipping=${key}#fulfillment`} aria-current={shippingTab === key ? 'page' : undefined}>{label}</Link>)}</nav>}
      <h3>{shipping ? shippingQueues[shippingTab] : 'Paid orders'}</h3>
      {fulfillment.docs.length ? <ul className="staff-list">{fulfillment.docs.map(order => {
        const lines = orderLines(order.items)
        return <li key={order.id}>
          <h3>Order #{order.id}</h3>
          <p>{order.provider === 'stripe' ? 'Stripe' : 'CHIP'} · Paid</p>
          {lines.length ? <ul>{lines.map(({ name, quantity }, index) =>
            <li key={index}>{quantity} × {name}</li>)}</ul> : <p>Item details unavailable.</p>}
          {shipping && order.currency.toLowerCase() === 'myr' && <Link href={`/staff/shipping/${order.id}`}>{shippingTab === 'pack' ? 'Arrange shipping' : 'View shipment'}</Link>}
          {(!shipping || ('planned' in order && !order.planned && shippingTab === 'pack')) && <form action={markOrderFulfilled} className="cart-actions" aria-label={`Fulfill order ${order.id}`}>
            <input type="hidden" name="id" value={order.id} />
            <button>Mark fulfilled</button>
          </form>}
        </li>
      })}</ul> : <p>No orders in this queue.</p>}
      <Pages label="Fulfillment pages" previous={fulfillmentPage > 1 ? fulfillmentPage - 1 : null}
        next={('hasNext' in fulfillment ? fulfillment.hasNext : fulfillment.hasNextPage) ? fulfillmentPage + 1 : null}
        href={page => href('fulfillment', page, 'fulfillment')} />
    </section>}
  </div>
}
