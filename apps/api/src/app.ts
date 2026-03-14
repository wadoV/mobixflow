import Fastify from 'fastify'
import cors from '@fastify/cors'
import jwt from '@fastify/jwt'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import { readFileSync } from 'fs'
import { join } from 'path'

import { db } from './infrastructure/db/client'
import { redis } from './infrastructure/redis/client'

import { authRoutes } from './modules/auth/routes'
import { shipmentsRoutes } from './modules/shipments/routes'
import { vehiclesRoutes } from './modules/vehicles/routes'
import { driversRoutes } from './modules/drivers/routes'
import { routesRoutes } from './modules/routes/routes'
import { analyticsRoutes } from './modules/analytics/routes'
import { alertsRoutes } from './modules/alerts/routes'

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    transport: process.env.NODE_ENV === 'development'
      ? { target: 'pino-pretty' }
      : undefined,
  },
})

async function bootstrap() {
  // ── Plugins ──────────────────────────────────────────────────
  await app.register(cors, {
    origin: process.env.ALLOWED_ORIGINS?.split(',') ?? ['http://localhost:5173'],
    credentials: true,
  })

  await app.register(rateLimit, {
    redis,
    max: 600,
    timeWindow: '1 minute',
    keyGenerator: (req) =>
      req.headers['x-forwarded-for'] as string ?? req.ip,
  })

  await app.register(jwt, {
    secret: {
      private: readFileSync(join(process.env.JWT_PRIVATE_KEY_PATH!)),
      public:  readFileSync(join(process.env.JWT_PUBLIC_KEY_PATH!)),
    },
    sign:   { algorithm: 'RS256', expiresIn: '15m' },
    verify: { algorithms: ['RS256'] },
  })

  await app.register(swagger, {
    openapi: {
      info: { title: 'MOBIXFLOW API', version: '1.0.0' },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
  })
  await app.register(swaggerUi, { routePrefix: '/docs' })

  // ── Routes ───────────────────────────────────────────────────
  await app.register(authRoutes,      { prefix: '/api/v1/auth' })
  await app.register(shipmentsRoutes, { prefix: '/api/v1/shipments' })
  await app.register(vehiclesRoutes,  { prefix: '/api/v1/vehicles' })
  await app.register(driversRoutes,   { prefix: '/api/v1/drivers' })
  await app.register(routesRoutes,    { prefix: '/api/v1/routes' })
  await app.register(analyticsRoutes, { prefix: '/api/v1/analytics' })
  await app.register(alertsRoutes,    { prefix: '/api/v1/alerts' })

  // ── Health check ─────────────────────────────────────────────
  app.get('/health', async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version,
  }))

  // ── Start ────────────────────────────────────────────────────
  const port = Number(process.env.PORT ?? 3000)
  await app.listen({ port, host: '0.0.0.0' })
  app.log.info(`MOBIXFLOW API running on port ${port}`)
}

// Graceful shutdown
const shutdown = async (signal: string) => {
  app.log.info(`Received ${signal}, shutting down...`)
  await app.close()
  await db.destroy()
  redis.disconnect()
  process.exit(0)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT',  () => shutdown('SIGINT'))

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err)
  process.exit(1)
})
