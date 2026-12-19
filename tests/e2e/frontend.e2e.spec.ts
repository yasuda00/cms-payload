import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'

const pixel = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

test('shows published products and denies public access to staff records and files', async ({ page, request }) => {
  const payload = await getPayload({ config })
  const key = randomUUID()
  const category = await payload.create({ collection: 'categories', data: { name: `Section ${key}`, slug: key } })
  const staff = await payload.create({
    collection: 'users',
    data: { email: `${key}@example.test`, password: randomUUID(), roles: ['staff'] },
  })
  const admin = await payload.create({
    collection: 'users',
    data: { email: `admin-${key}@example.test`, password: randomUUID(), roles: ['platform-admin'] },
  })
  const images = await Promise.all((['public', 'internal'] as const).map((visibility) =>
    payload.create({
      collection: 'media',
      data: { alt: visibility, visibility },
      file: { data: pixel, mimetype: 'image/gif', name: `${visibility}-${key}.gif`, size: pixel.length },
    }),
  ))
  const [publicImage, internalImage] = images
  const product = await payload.create({
    collection: 'products',
    data: {
      name: `Catalog item ${key}`,
      slug: key,
      currency: 'MYR',
      status: 'draft',
      price: 1200,
      category: category.id,
      image: publicImage.id,
      variants: [{ name: 'Small', sku: key, inventory: 4 }],
    },
  })

  try {
    await page.goto('http://localhost:3000')
    await expect(page.getByRole('heading', { name: 'Shop' })).toBeVisible()
    await page.getByRole('link', { name: category.name }).click()
    await expect(page.getByRole('heading', { name: product.name })).toHaveCount(0)
    await expect(page.getByText('No products to show.')).toBeVisible()

    await payload.update({ collection: 'products', id: product.id, user: admin, overrideAccess: false, data: { status: 'published' } })
    await page.reload()
    await expect(page.getByRole('heading', { name: product.name })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Variant' })).toHaveText(/Small.*12\.00/)
    await page.getByRole('button', { name: 'Add to cart' }).click()
    await expect(page.getByRole('status')).toHaveText('Added to cart.')
    await page.getByRole('link', { name: 'Cart', exact: true }).click()
    await expect(page.getByText(`${product.name} — Small`)).toBeVisible()
    await page.getByRole('combobox', { name: 'Quantity' }).selectOption('2')
    await page.reload()
    await expect(page.getByRole('combobox', { name: 'Quantity' })).toHaveValue('2')
    await expect(page.getByText(/24\.00/)).toBeVisible()
    await page.getByRole('button', { name: 'Remove' }).click()
    await expect(page.getByText('Your cart is empty.')).toBeVisible()
    await expect((await request.get('http://localhost:3000/api/orders')).ok()).toBe(false)

    const denied = async (path: string) => {
      const response = await request.get(new URL(path, 'http://localhost:3000').href)
      expect([401, 403, 404]).toContain(response.status())
    }
    await denied(`/api/users/${staff.id}`)
    await denied(`/api/media/${internalImage.id}`)
    await denied(internalImage.url!)
    expect((await request.get(new URL(publicImage.url!, 'http://localhost:3000').href)).ok()).toBe(true)

    const listing = await request.get(`http://localhost:3000/api/products/${product.id}`)
    expect(listing.ok()).toBe(true)
    expect((await listing.json()).variants[0]).not.toHaveProperty('inventory')
    await expect(payload.update({ collection: 'users', id: staff.id, user: staff, overrideAccess: false, data: { roles: ['platform-admin'] } })).rejects.toThrow()
    await expect(payload.update({ collection: 'products', id: product.id, user: staff, overrideAccess: false, data: { price: 1 } })).rejects.toThrow()
  } finally {
    await payload.delete({ collection: 'products', id: product.id })
    await payload.delete({ collection: 'categories', id: category.id })
    for (const image of images) await payload.delete({ collection: 'media', id: image.id })
    await payload.delete({ collection: 'users', id: staff.id })
    await payload.delete({ collection: 'users', id: admin.id })
  }
})
