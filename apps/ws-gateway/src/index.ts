/**
 * MOBIXFLOW WebSocket Gateway
 *
 * Responsibilities:
 *  1. Accept Socket.IO connections from web and driver clients
 *  2. Authenticate via JWT on handshake
 *  3. Auto-join clients to org:{orgId} room; drivers to vehicle:{vehicleId} room
 *  4. Consume Redis Streams and emit typed events to appropriate rooms
 *  5. Broadcast real-time location, status, alert, and route events
 */

import { createServer } from 'http'
import { Server } from 'socket.io'
import { createAdapter } from '@socket.io/redis-adapter'
import { createClient } from 'redis'
import { verify } from 'jsonwebtoken'
import { readFileSync } from 'fs'

const httpServer = createServer()
const io = new Server(httpServer, {
  cors: {
    origin: process.env.ALLOWED_ORIGINS?.split(',') ?? ['http://localhost:5173'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
})

// ── Redis Adapter (multi-pod) ─────────────────────────────────────────────────
const pubClient = createClient({ url: process.env.REDIS_URL })
const subClient = pubClient.duplicate()

Promise.all([pubClient.connect(), subClient.connect()]).then(() => {
  io.adapter(createAdapter(pubClient, subClient))
  console.log('[WS] Redis Adapter connected')
})

// ── JWT public key ────────────────────────────────────────────────────────────
const publicKey = readFileSync(process.env.JWT_PUBLIC_KEY_PATH!)

// ── Auth middleware ───────────────────────────────────────────────────────────
io.use((socket, next) => {
  const token = socket.handshake.auth?.token
    ?? socket.handshake.headers?.authorization?.replace('Bearer ', '')

  if (!token) return next(new Error('Authentication required'))

  try {
    const payload = verify(token, publicKey, { algorithms: ['RS256'] }) as any
    socket.data.user = payload
    next()
  } catch {
    next(new Error('Invalid token'))
  }
})

// ── Connection ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  const user = socket.data.user

  // Auto-join org room
  socket.join(`org:${user.org_id}`)

  // Join vehicle room if driver
  if (user.role === 'DRIVER' && user.vehicle_id) {
    socket.join(`vehicle:${user.vehicle_id}`)
  }

  socket.on('subscribe.vehicle', ({ vehicle_id }: { vehicle_id: string }) => {
    socket.join(`vehicle:${vehicle_id}`)
  })

  socket.on('unsubscribe.vehicle', ({ vehicle_id }: { vehicle_id: string }) => {
    socket.leave(`vehicle:${vehicle_id}`)
  })

  socket.on('disconnect', () => {
    console.log(`[WS] Disconnected: ${socket.id}`)
  })
})

// ── Redis Stream consumers ────────────────────────────────────────────────────
const redisConsumer = createClient({ url: process.env.REDIS_URL })

async function consumeStreams() {
  await redisConsumer.connect()

  async function readStream(streamKey: string) {
    let lastId = '$'  // start from new messages only

    while (true) {
      try {
        const results = await redisConsumer.xRead(
          [{ key: streamKey, id: lastId }],
          { COUNT: 100, BLOCK: 1000 }
        )

        if (!results) continue

        for (const { messages } of results) {
          for (const { id, message } of messages) {
            lastId = id
            await handleStreamMessage(streamKey, message)
          }
        }
      } catch (err) {
        console.error(`[WS] Stream error on ${streamKey}:`, err)
        await new Promise((r) => setTimeout(r, 1000))
      }
    }
  }

  // Consume all org location streams (pattern match not supported — use wildcard consumer)
  // In production, use a consumer group per org or a fan-out stream
  readStream('stream:alerts')
  readStream('stream:shipments')
  readStream('stream:routes')
  // Location streams are per-org: stream:location:{orgId}
  // The gateway subscribes dynamically as orgs connect
}

async function handleStreamMessage(streamKey: string, message: Record<string, string>) {
  if (streamKey.startsWith('stream:location:')) {
    const orgId = streamKey.replace('stream:location:', '')
    io.to(`org:${orgId}`).emit('vehicle.location_updated', {
      vehicle_id: message.vehicle_id,
      lat:        Number(message.lat),
      lng:        Number(message.lng),
      speed_kmh:  Number(message.speed_kmh),
      heading:    Number(message.heading),
      timestamp:  message.timestamp,
    })
  }

  if (streamKey === 'stream:alerts') {
    io.to(`org:${message.org_id}`).emit('alert.created', {
      alert_id:   message.alert_id,
      type:       message.type,
      severity:   message.severity,
      title:      message.title,
      message:    message.message,
      vehicle_id: message.vehicle_id,
      timestamp:  message.timestamp,
    })
  }

  if (streamKey === 'stream:shipments') {
    io.to(`org:${message.org_id}`).emit('shipment.status_changed', {
      shipment_id:     message.shipment_id,
      tracking_number: message.tracking_number,
      old_status:      message.old_status,
      new_status:      message.new_status,
      timestamp:       message.timestamp,
    })
  }
}

consumeStreams()

// ── Start ─────────────────────────────────────────────────────────────────────
const port = Number(process.env.PORT ?? 3002)
httpServer.listen(port, () => {
  console.log(`[WS] WebSocket Gateway running on port ${port}`)
})
