# MOBIXFLOW 🚛

> Real-time logistics platform — fleet tracking, route optimization, shipment management & analytics.

[![Node.js](https://img.shields.io/badge/Node.js-22_LTS-339933?logo=node.js)](https://nodejs.org)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript)](https://typescriptlang.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql)](https://postgresql.org)
[![License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

---

## Overview

MOBIXFLOW is a B2B logistics SaaS platform providing:

- **Live Fleet Tracking** — sub-30s GPS telemetry via TimescaleDB + WebSocket fan-out
- **AI Route Optimization** — CVRPTW solver (Google OR-Tools) reducing delivery costs 15–20%
- **Shipment Lifecycle** — order creation → dispatch → POD capture → client tracking
- **Predictive Analytics** — ML-based ETA prediction, maintenance health scoring, delay risk
- **Multi-Role Access** — Org Admin, Dispatcher, Driver, Client (token-based tracking)

**Projected impact per 100 vehicles, Year 1: $2.55M net ROI**

---

## Monorepo Structure

```
mobixflow/
├── apps/
│   ├── api/                  # Core API — Node.js 22 + Fastify 5 (Modular Monolith)
│   ├── web/                  # Frontend — React 18 + TypeScript + Tailwind v4
│   ├── location-ingest/      # GPS telemetry ingest service (high-frequency writes)
│   └── ws-gateway/           # WebSocket gateway — Socket.IO + Redis Adapter
├── packages/
│   └── shared-types/         # Shared TypeScript interfaces across all apps
├── infra/
│   ├── docker/               # Dockerfiles per service
│   ├── k8s/                  # Kubernetes manifests
│   └── nginx/                # API Gateway config
├── migrations/               # PostgreSQL + TimescaleDB migration files
├── scripts/                  # Dev utilities and seed scripts
└── docs/
    ├── architecture.md       # System architecture diagram
    ├── api/                  # OpenAPI specs
    └── ml-contracts.md       # ML service API contracts
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| **API Runtime** | Node.js 22 LTS + Fastify 5 |
| **Frontend** | React 18, TypeScript, Tailwind CSS v4, Vite |
| **Primary DB** | PostgreSQL 16 + PostGIS |
| **Time-Series** | TimescaleDB (location pings, 1-day hypertable chunks) |
| **Cache / Bus** | Redis 7 (KV cache + Streams + BullMQ) |
| **Real-time** | Socket.IO + Redis Adapter (multi-pod) |
| **Auth** | JWT RS256 + refresh token rotation + TOTP MFA |
| **Maps** | Mapbox GL JS (custom dark tile style) |
| **Charts** | Recharts |
| **State** | Zustand (UI) + TanStack Query (server) |
| **Container** | Docker + Kubernetes (HPA on ingest + WS services) |
| **CI/CD** | GitHub Actions + ArgoCD |

---

## Quick Start

### Prerequisites

- Node.js 22+
- Docker & Docker Compose
- PostgreSQL 16 (or use the Docker Compose setup)
- Redis 7 (or use the Docker Compose setup)

### 1. Clone and install

```bash
git clone https://github.com/your-org/mobixflow.git
cd mobixflow
npm install          # installs all workspaces via npm workspaces
```

### 2. Configure environment

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
cp apps/location-ingest/.env.example apps/location-ingest/.env
cp apps/ws-gateway/.env.example apps/ws-gateway/.env
```

Edit `.env` files with your local values (database URL, Redis URL, JWT keys, Mapbox token).

### 3. Start infrastructure

```bash
docker-compose up -d postgres redis
```

### 4. Run database migrations

```bash
npm run migrate -w apps/api
```

### 5. Seed development data

```bash
npm run seed -w apps/api
```

### 6. Start all services

```bash
npm run dev          # starts all apps in parallel via turbo
```

Services will be available at:

| Service | URL |
|---|---|
| Web App | http://localhost:5173 |
| Core API | http://localhost:3000 |
| Location Ingest | http://localhost:3001 |
| WebSocket Gateway | ws://localhost:3002 |
| API Docs (Swagger) | http://localhost:3000/docs |

---

## Development

### Run individual services

```bash
npm run dev -w apps/api
npm run dev -w apps/web
npm run dev -w apps/location-ingest
npm run dev -w apps/ws-gateway
```

### Run tests

```bash
npm run test            # all workspaces
npm run test -w apps/api
npm run test:coverage -w apps/api
```

### Database migrations

```bash
# Create a new migration
npm run migrate:create -- --name add_tracking_tokens -w apps/api

# Run pending migrations
npm run migrate -w apps/api

# Rollback last migration
npm run migrate:rollback -w apps/api
```

### Linting & formatting

```bash
npm run lint
npm run format
```

---

## Environment Variables

### `apps/api/.env`

```env
# Server
NODE_ENV=development
PORT=3000
API_BASE_URL=http://localhost:3000

# Database
DATABASE_URL=postgresql://mobixflow:password@localhost:5432/mobixflow
DATABASE_POOL_MIN=2
DATABASE_POOL_MAX=10

# Redis
REDIS_URL=redis://localhost:6379

# JWT (RS256 — generate with scripts/generate-keys.sh)
JWT_PRIVATE_KEY_PATH=./keys/private.pem
JWT_PUBLIC_KEY_PATH=./keys/public.pem
JWT_ACCESS_TTL=900
JWT_REFRESH_TTL=2592000

# S3 / MinIO
S3_ENDPOINT=http://localhost:9000
S3_BUCKET=mobixflow-uploads
S3_ACCESS_KEY=minioadmin
S3_SECRET_KEY=minioadmin

# External APIs
MAPS_API_KEY=your_here_maps_api_key
WEATHER_API_KEY=your_tomorrow_io_key
```

### `apps/web/.env`

```env
VITE_API_BASE_URL=http://localhost:3000/api/v1
VITE_WS_URL=ws://localhost:3002
VITE_MAPBOX_TOKEN=your_mapbox_public_token
```

---

## API Reference

Full OpenAPI specification is available at `/docs` when running the API in development mode.

### Authentication

All protected endpoints require:
```
Authorization: Bearer <access_token>
```

Token pair is obtained from `POST /api/v1/auth/login`. Access tokens expire in 15 minutes; use the refresh token to rotate.

### Key Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/auth/login` | — | Obtain JWT pair |
| `POST` | `/auth/refresh` | — | Rotate refresh token |
| `GET` | `/shipments` | Bearer | List shipments (paginated, filtered) |
| `POST` | `/shipments` | Bearer (Dispatcher+) | Create shipment |
| `GET` | `/track/:token` | — | Public shipment tracking |
| `POST` | `/shipments/:id/pod` | Bearer (Driver) | Submit proof of delivery |
| `GET` | `/vehicles` | Bearer (Dispatcher+) | List fleet vehicles |
| `GET` | `/vehicles/:id/location` | Bearer | Current vehicle location |
| `POST` | `/routes/optimize` | Bearer (Dispatcher+) | Trigger async route optimization |
| `GET` | `/analytics/overview` | Bearer (OrgAdmin+) | Dashboard KPIs |

---

## Architecture

See [`docs/architecture.md`](./docs/architecture.md) for the full system architecture diagram.

### Data Flow

```
GPS Device → MQTT → Location Ingest Service
                         │
                    TimescaleDB ←── Compression (7d), Retention (1yr)
                         │
                    Redis Streams
                         │
               ┌─────────┴──────────┐
               │                    │
        WebSocket Gateway    Alert Evaluator (BullMQ)
               │                    │
          Connected             Alerts table
          Browser              + Notifications
```

---

## Roles & Permissions

| Permission | Super Admin | Org Admin | Dispatcher | Driver | Client |
|---|:---:|:---:|:---:|:---:|:---:|
| Create shipments | ✓ | ✓ | ✓ | — | — |
| View all shipments | ✓ | ✓ | ✓ | own | own |
| Assign vehicles | ✓ | ✓ | ✓ | — | — |
| Update shipment status | ✓ | ✓ | ✓ | limited | — |
| View fleet | ✓ | ✓ | ✓ | own vehicle | — |
| Analytics | ✓ | ✓ | ✓ | — | — |
| Submit POD | — | — | — | ✓ | — |
| Public tracking | — | — | — | — | token |

---

## Deployment

### Docker Compose (local / staging)

```bash
docker-compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

### Kubernetes (production)

```bash
kubectl apply -f infra/k8s/namespace.yaml
kubectl apply -f infra/k8s/
```

### Environment-specific scaling

| Service | Dev | Staging | Production |
|---|---|---|---|
| Core API | 1 pod | 2 pods | 2–8 pods (HPA) |
| Location Ingest | 1 pod | 2 pods | 2–10 pods (HPA on RPS) |
| WebSocket Gateway | 1 pod | 2 pods | 2–6 pods (sticky sessions) |
| PostgreSQL | Local | RDS t3.large | RDS r6g.xlarge + read replica |
| Redis | Local | ElastiCache r6g.large | ElastiCache r6g.xlarge cluster |

---

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feat/your-feature`
3. Commit with conventional commits: `git commit -m "feat(shipments): add bulk status update"`
4. Open a pull request against `main`

### Branch naming

- `feat/` — new features
- `fix/` — bug fixes
- `chore/` — tooling, deps, config
- `docs/` — documentation only
- `ml/` — ML model or pipeline changes

---

## License

MIT © MOBIXFLOW Inc.
