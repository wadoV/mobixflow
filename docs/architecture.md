# MOBIXFLOW — System Architecture

## High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          CLIENT LAYER                                    │
│                                                                           │
│   ┌───────────────┐    ┌───────────────┐    ┌──────────────────────┐    │
│   │  Web App      │    │  Driver App   │    │  Client Tracking     │    │
│   │  React 18     │    │  PWA (mobile) │    │  Public page         │    │
│   │  Tailwind v4  │    │  Offline-first│    │  No login required   │    │
│   └───────┬───────┘    └───────┬───────┘    └──────────┬───────────┘    │
└───────────┼────────────────────┼──────────────────────┼─────────────────┘
            │ HTTPS              │ HTTPS                 │ HTTPS
┌───────────▼────────────────────▼──────────────────────▼─────────────────┐
│                       API GATEWAY (Kong / Nginx)                          │
│              Rate limiting · JWT verification · Routing · CORS           │
└───────────┬────────────────────┬──────────────────────┬─────────────────┘
            │                    │                       │
    ┌───────▼────────┐  ┌────────▼───────┐   ┌─────────▼──────────┐
    │   Core API     │  │ Location Ingest│   │  WebSocket Gateway  │
    │  Fastify 5     │  │ Fastify 5      │   │  Socket.IO          │
    │  Modular       │  │ MQTT consumer  │   │  Redis Adapter      │
    │  Monolith      │  │ Batch writer   │   │  Room: org/vehicle  │
    └───────┬────────┘  └────────┬───────┘   └─────────┬──────────┘
            │                    │                       │
            └──────────┬─────────┘                       │
                       │                                  │
    ┌──────────────────▼──────────────────────────────────▼──────────────┐
    │                      INTERNAL MESSAGE BUS                            │
    │                   Redis Streams (event fan-out)                      │
    │   stream:location:{orgId}  ·  stream:alerts  ·  stream:shipments    │
    └──────┬──────────────────────────────────────────────────────────────┘
           │
    ┌──────▼──────────────────────────────────────────────────────────────┐
    │                         DATA LAYER                                   │
    │                                                                       │
    │  ┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐ │
    │  │  PostgreSQL 16   │   │  TimescaleDB     │   │  Redis 7         │ │
    │  │  + PostGIS       │   │  (location_pings)│   │  Cache + Streams │ │
    │  │                  │   │  Hypertable:     │   │                  │ │
    │  │  - organizations │   │  1-day chunks    │   │  KV: vehicle pos │ │
    │  │  - users         │   │  Compress: 7d    │   │  KV: ETA cache   │ │
    │  │  - vehicles      │   │  Retain: 1yr     │   │  KV: sessions    │ │
    │  │  - shipments     │   │  Continuous agg: │   │  Queue: BullMQ   │ │
    │  │  - routes        │   │  5-min summaries │   │  Streams: events │ │
    │  │  - drivers       │   └──────────────────┘   └──────────────────┘ │
    │  │  - alerts        │                                                 │
    │  │  - events (audit)│   ┌──────────────────┐                        │
    │  │  - maintenance   │   │  S3 / MinIO      │                        │
    │  │  - geofences     │   │  POD photos      │                        │
    │  │  - tracking_token│   │  Signatures      │                        │
    │  │  - pod_submissns │   │  Documents       │                        │
    │  └──────────────────┘   └──────────────────┘                        │
    └─────────────────────────────────────────────────────────────────────┘
```

## Service Architecture Detail

### Core API (Modular Monolith)

```
apps/api/src/
├── modules/
│   ├── auth/           # JWT, MFA, refresh, tracking tokens
│   ├── shipments/      # CRUD, status machine, POD, public tracking
│   ├── vehicles/       # CRUD, location snapshot, history
│   ├── drivers/        # CRUD, assignments, license management
│   ├── routes/         # Route CRUD, optimization job dispatch
│   ├── analytics/      # Aggregate queries, KPI endpoints
│   └── alerts/         # Alert rules, alert feed, acknowledgement
├── infrastructure/
│   ├── db/             # Knex.js client, PgBouncer pool config
│   ├── redis/          # Redis client, cache helpers, stream publisher
│   └── queue/          # BullMQ workers and job definitions
└── shared/
    ├── middleware/     # Auth guard, rate limiter, CORS, request logger
    ├── types/          # Shared TypeScript types (re-exported from shared-types pkg)
    └── utils/          # Response helpers, error factory, pagination
```

### Location Ingest Service

```
GPS Device
    │ MQTT publish
    ▼
apps/location-ingest/src/
├── mqtt/               # MQTT broker subscriber (mosquitto / AWS IoT Core)
├── validator/          # Lat/lng range check, device token auth
├── batcher/            # 500ms buffer, bulk INSERT via pg COPY protocol
├── publisher/          # Publish to Redis Stream stream:location:{orgId}
└── geofence/           # Async geofence intersection check → alert trigger
```

**Throughput:** up to 120 pings/min per device × fleet size. Batching reduces DB write IOPS by ~100×.

### WebSocket Gateway

```
apps/ws-gateway/src/
├── server/             # Socket.IO server + Redis Adapter for multi-pod
├── auth/               # Validate Bearer JWT on handshake
├── rooms/              # org:{orgId}, vehicle:{id}, shipment:{id} rooms
├── consumer/           # Redis Stream consumer → room emit
└── events/             # Typed event definitions matching ML contracts
```

**Rooms:** Clients auto-join `org:{orgId}`. Dispatchers subscribe to individual `vehicle:{id}` rooms. Clients subscribe to `shipment:{id}` via tracking token.

## Data Flow Diagrams

### Real-Time Vehicle Tracking

```
GPS Device ──MQTT──► Location Ingest ──batch INSERT──► TimescaleDB
                             │
                      Redis Stream publish
                      stream:location:{orgId}
                             │
                      ┌──────▼──────┐
                      │WS Gateway   │ ──emit vehicle.location_updated──► Browser
                      └─────────────┘
                             │
                      Geofence Worker ──if crossing──► alert INSERT + stream:alerts
```

### Shipment Status Update

```
Driver App ──PUT /shipments/:id/status──► Core API
                                              │
                                      Validate transition
                                      (state machine)
                                              │
                                    ┌─────────▼──────────┐
                                    │  shipments UPDATE   │
                                    │  events INSERT      │  ← audit log
                                    └─────────┬──────────┘
                                              │
                                    Redis Stream publish
                                    stream:shipments
                                              │
                                    WS Gateway ──emit shipment.status_changed──► Client
                                              │
                                    BullMQ job: send email/SMS notification
```

### Route Optimization (Async)

```
Dispatcher ──POST /routes/optimize──► Core API
                                          │
                                   Create BullMQ job
                                   queue: route-optimization
                                          │
                               ┌──────────▼─────────────┐
                               │  ML Service Worker      │
                               │  OR-Tools CVRPTW solver │
                               │  + traffic matrix API   │
                               └──────────┬─────────────┘
                                          │
                                  routes UPDATE (waypoints, polyline)
                                          │
                               Redis Stream publish
                               stream:routes
                                          │
                               WS Gateway ──emit route.optimized──► Dispatcher UI
```

## Database Schema Overview

```
organizations ──1:N──► users
     │                   │
     │              ┌────┴────┐
     │          drivers    (role)
     │              │
     ├──────────► vehicles ◄──── drivers (current_vehicle_id)
     │              │
     │         location_pings (TimescaleDB hypertable)
     │
     ├──────────► shipments
     │               │
     │          shipment_items
     │               │
     │             routes ──── waypoints (JSONB)
     │               │
     │           pod_submissions
     │               │
     │         tracking_tokens
     │
     ├──────────► geofences (PostGIS POLYGON)
     │
     ├──────────► alerts ◄──── alert_rules
     │
     ├──────────► events (append-only audit log)
     │
     └──────────► maintenance_records
                  maintenance_schedules
```

## ML Service Integration

```
Core API
    │
    ├── BullMQ queue: route-optimization
    │       └── Worker: calls OR-Tools service → result to routes table
    │
    ├── BullMQ queue: eta-prediction
    │       └── Worker: calls ML inference API → cache ml:eta:{shipmentId} TTL 30s
    │
    ├── BullMQ queue: maintenance-scoring (nightly batch)
    │       └── Worker: calls ML inference API → cache ml:health:{vehicleId} TTL 5m
    │
    └── BullMQ queue: anomaly-detection
            └── Worker: evaluates location stream → inserts alerts on threshold breach
```

See [`docs/ml-contracts.md`](./ml-contracts.md) for full ML service API specifications.

## Security Architecture

```
Internet ──TLS 1.3──► Kong API Gateway
                            │
                    JWT RS256 verification
                    (public key, no auth service hit)
                            │
                    Rate limiting (Redis counters)
                    CORS allowlist
                            │
                    ┌───────▼────────┐
                    │  Core API      │
                    │                │
                    │  Role guard    │ ← checks JWT claims: role, org_id
                    │  middleware    │
                    │                │
                    │  Input         │ ← Fastify JSON Schema (Ajv)
                    │  validation    │
                    └───────┬────────┘
                            │ mTLS (Istio service mesh)
                    ┌───────▼────────┐
                    │   PostgreSQL   │ ← least-privilege DB user
                    │   (AES-256     │   no DDL permissions
                    │   at rest)     │
                    └────────────────┘
```

## Scalability Profile

| Service | Scaling Trigger | Min | Max |
|---|---|---|---|
| Core API | CPU > 60% | 2 | 8 |
| Location Ingest | RPS > 500 | 2 | 10 |
| WebSocket Gateway | Connections > 5k per pod | 2 | 6 |
| BullMQ Workers | Queue depth > 100 jobs | 1 | 4 |

**Connection pooling:** PgBouncer (transaction mode) between all API pods and PostgreSQL. Max 100 DB connections regardless of pod count.
