import type { PayloadRequest } from 'payload'

export const isPlatformAdmin = ({ req }: { req: PayloadRequest }) =>
  req.user?.roles?.includes('platform-admin') ?? false