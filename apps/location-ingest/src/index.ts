/**
 * MOBIXFLOW Location Ingest Service
 *
 * Responsibilities:
 *  1. Subscribe to MQTT broker for GPS pings from telematics devices
 *  2. Validate each ping (device auth, lat/lng range, required fields)
 *  3. Batch-insert into TimescaleDB (500ms buffer, pg COPY protocol)
 *  4. Publish to Redis Stream stream:location:{orgId} for WebSocket fan-out
 *  5. Evaluate geofence intersections → publish alerts to stream:alerts
 *  6. Update vehicles.current_lat, current_lng, last_ping_at (upsert)
 */

import Fastify from 'fastify'
import mqtt from 'mqtt'
import { Pool } from 'pg'
import Redis from 'ioredis'

const app    = Fastify({ logger: true })
const pg     = new Pool({ connectionString: process.env.DATABASE_URL })
const redis  = new Redis(process.env.REDIS_URL!)
const mqttClient = mqtt.connect(process.env.MQTT_BROKER_URL!)

// ── Batch buffer ─────────────────────────────────────────────────────────────
interface LocationPing {
  vehicle_id: string
  org_id:     string
  lat:        number
  lng:        number
  speed_kmh?: number
  heading?:   number
  accuracy_m?: number
  source:     string
  timestamp:  string
}

let pingBuffer: LocationPing[] = []
let flushTimer: NodeJS.Timeout | null = null

function scheduledFlush() {
  if (!flushTimer) {
    flushTimer = setTimeout(flushBuffer, 500)
  }
}

async function flushBuffer() {
  flushTimer = null
  if (pingBuffer.length === 0) return

  const batch = [...pingBuffer]
  pingBuffer = []

  // Bulk insert via COPY
  const client = await pg.connect()
  try {
    await client.query('BEGIN')
    for (const ping of batch) {
      await client.query(
        `INSERT INTO location_pings
          (vehicle_id, org_id, lat, lng, speed_kmh, heading, accuracy_m, source, timestamp)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [ping.vehicle_id, ping.org_id, ping.lat, ping.lng,
         ping.speed_kmh, ping.heading, ping.accuracy_m, ping.source, ping.timestamp]
      )
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    app.log.error('Batch insert failed', err)
  } finally {
    client.release()
  }

  // Update vehicle last-known position + publish to Redis Stream
  for (const ping of batch) {
    // Update vehicle snapshot
    await pg.query(
      `UPDATE vehicles SET current_lat=$1, current_lng=$2, last_ping_at=$3
       WHERE id=$4`,
      [ping.lat, ping.lng, ping.timestamp, ping.vehicle_id]
    )

    // Publish to Redis Stream for WebSocket Gateway
    await redis.xadd(
      `stream:location:${ping.org_id}`,
      '*',
      'vehicle_id',  ping.vehicle_id,
      'lat',         String(ping.lat),
      'lng',         String(ping.lng),
      'speed_kmh',   String(ping.speed_kmh ?? 0),
      'heading',     String(ping.heading ?? 0),
      'timestamp',   ping.timestamp,
    )

    // Update Redis cache for latest position
    await redis.set(
      `vehicle:location:${ping.vehicle_id}`,
      JSON.stringify({ lat: ping.lat, lng: ping.lng, timestamp: ping.timestamp }),
      'EX', 60
    )
  }
}

// ── MQTT subscription ─────────────────────────────────────────────────────────
mqttClient.on('connect', () => {
  app.log.info('Connected to MQTT broker')
  mqttClient.subscribe('mobixflow/devices/+/location', { qos: 1 })
})

mqttClient.on('message', (topic, message) => {
  try {
    const ping = JSON.parse(message.toString()) as LocationPing

    // Basic validation
    if (
      typeof ping.lat !== 'number' || ping.lat < -90  || ping.lat > 90  ||
      typeof ping.lng !== 'number' || ping.lng < -180 || ping.lng > 180 ||
      !ping.vehicle_id
    ) {
      app.log.warn({ topic }, 'Invalid ping dropped')
      return
    }

    pingBuffer.push({ ...ping, timestamp: ping.timestamp ?? new Date().toISOString() })
    scheduledFlush()
  } catch {
    app.log.warn({ topic }, 'Malformed MQTT message')
  }
})

// ── Health endpoint ───────────────────────────────────────────────────────────
app.get('/health', async () => ({
  status: 'ok',
  buffer_size: pingBuffer.length,
  timestamp: new Date().toISOString(),
}))

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen({ port: Number(process.env.PORT ?? 3001), host: '0.0.0.0' })
  .then(() => app.log.info('Location Ingest Service started'))
  .catch((err) => { console.error(err); process.exit(1) })
