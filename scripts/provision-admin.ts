import { getPayload } from 'payload'

import config from '../src/payload.config'

const email = process.argv[2]?.trim().toLowerCase()
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD
delete process.env.BOOTSTRAP_ADMIN_PASSWORD

if (!email) throw new Error('Usage: npm run payload -- run scripts/provision-admin.ts EMAIL')

const payload = await getPayload({ config })
try {
  const { docs: [existing] } = await payload.find({
    collection: 'users',
    where: { email: { equals: email } },
    limit: 1,
  })
  if (existing) {
    const roles = existing.roles ?? []
    if (!roles.includes('platform-admin')) {
      await payload.update({
        collection: 'users',
        id: existing.id,
        data: { roles: [...roles, 'platform-admin'] },
      })
    }
  } else {
    if (!password || password.length < 16) {
      throw new Error('Set BOOTSTRAP_ADMIN_PASSWORD to at least 16 characters for a new account.')
    }
    await payload.create({
      collection: 'users',
      data: { email, password, roles: ['platform-admin'] },
    })
  }
  console.log('Platform admin provisioned.')
} finally {
  await payload.destroy()
}
