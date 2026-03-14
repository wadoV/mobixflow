import type { FastifyRequest, FastifyReply } from 'fastify'

export type UserRole =
  | 'SUPER_ADMIN'
  | 'ORG_ADMIN'
  | 'DISPATCHER'
  | 'DRIVER'
  | 'CLIENT'

export interface JWTPayload {
  sub:    string    // user id
  org_id: string
  role:   UserRole
  plan:   string
  iat:    number
  exp:    number
}

export async function requireAuth(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  try {
    await req.jwtVerify()
  } catch {
    reply.status(401).send({ message: 'Unauthorized' })
  }
}

export function requireRole(allowedRoles: UserRole[]) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = (req as any).user as JWTPayload
    if (!allowedRoles.includes(user.role)) {
      reply.status(403).send({ message: 'Forbidden: insufficient role' })
    }
  }
}
