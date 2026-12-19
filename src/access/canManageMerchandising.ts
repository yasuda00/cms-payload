import type { PayloadRequest } from 'payload'

import { isPlatformAdmin } from './isPlatformAdmin'

export const canManageMerchandising = ({ req }: { req: PayloadRequest }) =>
  isPlatformAdmin({ req }) ||
  Boolean(req.user?.roles?.includes('staff') && req.user.departments?.includes('Merchandising'))