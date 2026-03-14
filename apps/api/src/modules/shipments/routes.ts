import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { db } from '../../infrastructure/db/client'
import { cache } from '../../infrastructure/redis/client'
import { requireAuth, requireRole } from '../../shared/middleware/auth'

const CreateShipmentSchema = z.object({
  priority:              z.enum(['standard', 'express', 'critical']).default('standard'),
  client_id:             z.string().uuid().optional(),
  origin_address:        z.string().min(1).max(500),
  origin_city:           z.string().min(1).max(100),
  origin_country:        z.string().length(3),
  origin_lat:            z.number().min(-90).max(90).optional(),
  origin_lng:            z.number().min(-180).max(180).optional(),
  origin_contact_name:   z.string().max(200).optional(),
  origin_contact_phone:  z.string().max(30).optional(),
  dest_address:          z.string().min(1).max(500),
  dest_city:             z.string().min(1).max(100),
  dest_country:          z.string().length(3),
  dest_lat:              z.number().min(-90).max(90).optional(),
  dest_lng:              z.number().min(-180).max(180).optional(),
  dest_contact_name:     z.string().max(200).optional(),
  dest_contact_phone:    z.string().max(30).optional(),
  pickup_window_start:   z.string().datetime().optional(),
  pickup_window_end:     z.string().datetime().optional(),
  estimated_delivery:    z.string().datetime().optional(),
  total_weight_kg:       z.number().positive().optional(),
  total_volume_m3:       z.number().positive().optional(),
  declared_value:        z.number().nonnegative().optional(),
  currency:              z.string().length(3).default('USD'),
  requires_signature:    z.boolean().default(false),
  is_fragile:            z.boolean().default(false),
  requires_refrigeration: z.boolean().default(false),
  notes:                 z.string().max(2000).optional(),
  items:                 z.array(z.object({
    description:    z.string().min(1).max(500),
    quantity:       z.number().int().positive().default(1),
    weight_kg:      z.number().positive().optional(),
    declared_value: z.number().nonnegative().optional(),
  })).optional(),
})

function generateTrackingNumber(): string {
  const year   = new Date().getFullYear()
  const random = Math.random().toString(36).substring(2, 8).toUpperCase()
  return `MBX-${year}-${random}`
}

export async function shipmentsRoutes(app: FastifyInstance) {
  // ── GET /shipments ───────────────────────────────────────────
  app.get('/', {
    preHandler: [requireAuth],
  }, async (req, reply) => {
    const { status, priority, page = 1, limit = 20 } = req.query as Record<string, string>
    const user = (req as any).user

    const query = db('shipments')
      .where('org_id', user.org_id)
      .orderBy('created_at', 'desc')
      .limit(Number(limit))
      .offset((Number(page) - 1) * Number(limit))

    if (status)   query.where('status', status)
    if (priority) query.where('priority', priority)
    if (user.role === 'DRIVER')  query.where('assigned_driver_id', user.sub)
    if (user.role === 'CLIENT')  query.where('client_id', user.sub)

    const [shipments, [{ count }]] = await Promise.all([
      query,
      db('shipments').where('org_id', user.org_id).count('id as count'),
    ])

    return reply.send({
      data: shipments,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total: Number(count),
        pages: Math.ceil(Number(count) / Number(limit)),
      },
    })
  })

  // ── POST /shipments ──────────────────────────────────────────
  app.post('/', {
    preHandler: [requireAuth, requireRole(['SUPER_ADMIN', 'ORG_ADMIN', 'DISPATCHER'])],
  }, async (req, reply) => {
    const body   = CreateShipmentSchema.parse(req.body)
    const user   = (req as any).user
    const { items, ...shipmentData } = body

    const [shipment] = await db('shipments').insert({
      ...shipmentData,
      org_id:           user.org_id,
      dispatcher_id:    user.sub,
      tracking_number:  generateTrackingNumber(),
      status:           'pending',
    }).returning('*')

    if (items?.length) {
      await db('shipment_items').insert(
        items.map((item) => ({ ...item, shipment_id: shipment.id }))
      )
    }

    await db('events').insert({
      org_id:      user.org_id,
      actor_id:    user.sub,
      actor_role:  user.role,
      action:      'shipment.created',
      entity_type: 'shipment',
      entity_id:   shipment.id,
      after_state: shipment,
    })

    return reply.status(201).send(shipment)
  })

  // ── GET /shipments/:id ───────────────────────────────────────
  app.get('/:id', {
    preHandler: [requireAuth],
  }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const user = (req as any).user

    const shipment = await db('shipments')
      .where({ id, org_id: user.org_id })
      .first()

    if (!shipment) return reply.status(404).send({ message: 'Shipment not found' })

    return reply.send(shipment)
  })

  // ── GET /:tracking/public — unauthenticated tracking ─────────
  app.get('/track/:token', async (req, reply) => {
    const { token } = req.params as { token: string }

    const cacheKey = `shipment:public:${token}`
    const cached   = await cache.get(cacheKey)
    if (cached) return reply.send(cached)

    const trackingToken = await db('tracking_tokens')
      .where({ token_hash: token, is_revoked: false })
      .where('expires_at', '>', new Date())
      .first()

    if (!trackingToken) {
      return reply.status(404).send({ message: 'Tracking link not found or expired' })
    }

    await db('tracking_tokens').where('id', trackingToken.id).increment('access_count', 1)

    const shipment = await db('shipments')
      .where('id', trackingToken.shipment_id)
      .select(
        'tracking_number', 'status', 'origin_city', 'dest_city',
        'estimated_delivery', 'actual_delivery_at', 'pod_photo_url'
      )
      .first()

    const vehicle = await db('vehicles')
      .where('id', shipment?.assigned_vehicle_id)
      .select('current_lat', 'current_lng', 'last_ping_at')
      .first()

    const result = { ...shipment, current_location: vehicle ?? null }

    await cache.set(cacheKey, result, 30)
    return reply.send(result)
  })

  // ── PUT /shipments/:id/status ────────────────────────────────
  app.put('/:id/status', {
    preHandler: [requireAuth],
  }, async (req, reply) => {
    const { id }     = req.params as { id: string }
    const { status } = req.body as { status: string }
    const user       = (req as any).user

    const shipment = await db('shipments').where({ id, org_id: user.org_id }).first()
    if (!shipment) return reply.status(404).send({ message: 'Not found' })

    // Validate state machine transitions
    const ALLOWED: Record<string, string[]> = {
      pending:           ['confirmed', 'cancelled'],
      confirmed:         ['picked_up', 'cancelled'],
      picked_up:         ['in_transit'],
      in_transit:        ['out_for_delivery', 'failed'],
      out_for_delivery:  ['delivered', 'failed'],
    }

    if (!ALLOWED[shipment.status]?.includes(status)) {
      return reply.status(409).send({
        message: `Cannot transition from '${shipment.status}' to '${status}'`,
      })
    }

    const [updated] = await db('shipments')
      .where('id', id)
      .update({ status, updated_at: new Date() })
      .returning('*')

    await cache.invalidatePattern(`shipment:public:*`)

    return reply.send(updated)
  })
}
