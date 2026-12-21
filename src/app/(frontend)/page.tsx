import Link from 'next/link'
import { getPayload } from 'payload'

import config from '@/payload.config'
import { formatPrice } from '@/shop/cart'
import { AddToCart } from './cart/controls'

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string | string[]; page?: string | string[] }>
}) {
  const params = await searchParams
  const section = typeof params.section === 'string' ? params.section : undefined
  const pageNumber = typeof params.page === 'string' ? Number(params.page) : 1
  const payload = await getPayload({ config })
  const categories = await payload.find({
    collection: 'categories',
    overrideAccess: false,
    pagination: false,
    sort: 'name',
  })
  const products = await payload.find({
    collection: 'products',
    overrideAccess: false,
    ...(section ? { where: { 'category.slug': { equals: section } } } : {}),
    sort: ['name', 'id'],
    depth: 1,
    limit: 24,
    page: Number.isSafeInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1,
  })

  const pageHref = (number: number) =>
    `/?${new URLSearchParams({ ...(section ? { section } : {}), page: String(number) })}`

  return (
    <div className="catalog">
      <h1>Shop</h1>
      <p><Link href="/staff">Staff portal</Link></p>
      <nav aria-label="Shopping sections">
        <Link href="/" aria-current={!section ? 'page' : undefined}>All products</Link>
        <Link href="/cart">Cart</Link>
        {categories.docs.map((category) => (
          <Link key={category.id} href={`/?section=${encodeURIComponent(category.slug)}`}
            aria-current={section === category.slug ? 'page' : undefined}>
            {category.name}
          </Link>
        ))}
      </nav>
      {products.docs.length === 0 && <p>No products to show.</p>}
      <ul className="products">
        {products.docs.map((product) => {
          const image = typeof product.image === 'object' ? product.image : null
          const baseItem = { productId: product.id, currency: product.currency, quantity: 1 }
          const items = product.variants?.length ? product.variants.flatMap(variant => variant.id ? [{
            ...baseItem, variantId: variant.id, name: `${product.name} — ${variant.name}`, price: variant.price ?? product.price,
          }] : []) : [{ ...baseItem, variantId: null, name: product.name, price: product.price }]
          return (
            <li key={product.id}>
              {/* Payload serves this file through collection access control. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {image?.url && <img src={image.url} alt={image.alt} width={image.width ?? undefined} height={image.height ?? undefined} loading="lazy" />}
              <h2>{product.name}</h2>
              {product.description && <p>{product.description}</p>}
              <p>{formatPrice(product.price, product.currency)}</p>
              <AddToCart items={items} />
            </li>
          )
        })}
      </ul>
      {(products.prevPage || products.nextPage) && <nav aria-label="Catalog pages">
        {products.prevPage && <Link href={pageHref(products.prevPage)}>Previous</Link>}
        {products.nextPage && <Link href={pageHref(products.nextPage)}>Next</Link>}
      </nav>}
    </div>
  )
}
