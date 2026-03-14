-- MOBIXFLOW Initial Schema Migration
-- Run with: npm run migrate -w apps/api
-- Requires: PostgreSQL 16 + TimescaleDB extension + PostGIS extension

-- ── Extensions ───────────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";
CREATE EXTENSION IF NOT EXISTS "timescaledb";

-- ── Updated-at trigger function ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ── organizations ─────────────────────────────────────────────────────────────
CREATE TABLE organizations (
  id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  name          VARCHAR(255) NOT NULL,
  slug          VARCHAR(100) NOT NULL UNIQUE,
  plan          VARCHAR(50)  NOT NULL DEFAULT 'starter',
  status        VARCHAR(50)  NOT NULL DEFAULT 'active',
  settings      JSONB        NOT NULL DEFAULT '{}',
  max_vehicles  INTEGER      NOT NULL DEFAULT 10,
  max_users     INTEGER      NOT NULL DEFAULT 25,
  billing_email VARCHAR(255),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_organizations_slug ON organizations(slug);

-- ── users ─────────────────────────────────────────────────────────────────────
CREATE TABLE users (
  id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              UUID         NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email               VARCHAR(255) NOT NULL,
  password_hash       VARCHAR(255) NOT NULL,
  role                VARCHAR(50)  NOT NULL,
  first_name          VARCHAR(100) NOT NULL,
  last_name           VARCHAR(100) NOT NULL,
  phone               VARCHAR(30),
  avatar_url          VARCHAR(500),
  timezone            VARCHAR(100) NOT NULL DEFAULT 'UTC',
  preferred_locale    VARCHAR(10)  NOT NULL DEFAULT 'en',
  is_active           BOOLEAN      NOT NULL DEFAULT TRUE,
  is_email_verified   BOOLEAN      NOT NULL DEFAULT FALSE,
  last_login_at       TIMESTAMPTZ,
  mfa_secret          VARCHAR(255),
  mfa_enabled         BOOLEAN      NOT NULL DEFAULT FALSE,
  mfa_recovery_codes  TEXT[],
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, email)
);
CREATE INDEX idx_users_org_id ON users(org_id);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_role ON users(role);
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── refresh_tokens ────────────────────────────────────────────────────────────
CREATE TABLE refresh_tokens (
  id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(255) NOT NULL UNIQUE,
  device_info JSONB,
  expires_at  TIMESTAMPTZ  NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens(user_id);

-- ── vehicles ─────────────────────────────────────────────────────────────────
CREATE TABLE vehicles (
  id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            UUID         NOT NULL REFERENCES organizations(id),
  plate_number      VARCHAR(30)  NOT NULL,
  vin               VARCHAR(50)  UNIQUE,
  type              VARCHAR(50)  NOT NULL,
  make              VARCHAR(100),
  model             VARCHAR(100),
  year              SMALLINT,
  color             VARCHAR(50),
  capacity_kg       NUMERIC(10,2),
  capacity_m3       NUMERIC(8,2),
  fuel_type         VARCHAR(30)  NOT NULL DEFAULT 'diesel',
  status            VARCHAR(50)  NOT NULL DEFAULT 'idle',
  current_driver_id UUID,
  current_lat       NUMERIC(10,7),
  current_lng       NUMERIC(10,7),
  last_ping_at      TIMESTAMPTZ,
  odometer_km       NUMERIC(12,2) NOT NULL DEFAULT 0,
  metadata          JSONB        NOT NULL DEFAULT '{}',
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, plate_number)
);
CREATE INDEX idx_vehicles_org_id ON vehicles(org_id);
CREATE INDEX idx_vehicles_status ON vehicles(status);
CREATE TRIGGER trg_vehicles_updated_at BEFORE UPDATE ON vehicles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── drivers ──────────────────────────────────────────────────────────────────
CREATE TABLE drivers (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID        NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  org_id              UUID        NOT NULL REFERENCES organizations(id),
  license_number      VARCHAR(100) NOT NULL,
  license_class       VARCHAR(20),
  license_expiry      DATE        NOT NULL,
  license_country     VARCHAR(3)  NOT NULL,
  license_doc_url     VARCHAR(500),
  status              VARCHAR(50) NOT NULL DEFAULT 'available',
  current_vehicle_id  UUID        REFERENCES vehicles(id) ON DELETE SET NULL,
  rating              NUMERIC(3,2) CHECK (rating >= 0 AND rating <= 5),
  total_trips         INTEGER     NOT NULL DEFAULT 0,
  total_km            NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_drivers_org_id ON drivers(org_id);
CREATE INDEX idx_drivers_status ON drivers(status);
CREATE TRIGGER trg_drivers_updated_at BEFORE UPDATE ON drivers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── shipments ────────────────────────────────────────────────────────────────
CREATE TABLE shipments (
  id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                UUID         NOT NULL REFERENCES organizations(id),
  tracking_number       VARCHAR(30)  NOT NULL UNIQUE,
  status                VARCHAR(50)  NOT NULL DEFAULT 'pending',
  priority              VARCHAR(20)  NOT NULL DEFAULT 'standard',
  client_id             UUID         REFERENCES users(id) ON DELETE SET NULL,
  dispatcher_id         UUID         REFERENCES users(id) ON DELETE SET NULL,
  assigned_vehicle_id   UUID         REFERENCES vehicles(id) ON DELETE SET NULL,
  assigned_driver_id    UUID         REFERENCES drivers(id) ON DELETE SET NULL,
  origin_address        VARCHAR(500) NOT NULL,
  origin_city           VARCHAR(100) NOT NULL,
  origin_country        VARCHAR(3)   NOT NULL,
  origin_lat            NUMERIC(10,7),
  origin_lng            NUMERIC(10,7),
  origin_contact_name   VARCHAR(200),
  origin_contact_phone  VARCHAR(30),
  dest_address          VARCHAR(500) NOT NULL,
  dest_city             VARCHAR(100) NOT NULL,
  dest_country          VARCHAR(3)   NOT NULL,
  dest_lat              NUMERIC(10,7),
  dest_lng              NUMERIC(10,7),
  dest_contact_name     VARCHAR(200),
  dest_contact_phone    VARCHAR(30),
  total_weight_kg       NUMERIC(10,3),
  total_volume_m3       NUMERIC(8,3),
  declared_value        NUMERIC(14,2),
  currency              VARCHAR(3)   NOT NULL DEFAULT 'USD',
  requires_signature    BOOLEAN      NOT NULL DEFAULT FALSE,
  is_fragile            BOOLEAN      NOT NULL DEFAULT FALSE,
  requires_refrigeration BOOLEAN     NOT NULL DEFAULT FALSE,
  pickup_window_start   TIMESTAMPTZ,
  pickup_window_end     TIMESTAMPTZ,
  estimated_delivery    TIMESTAMPTZ,
  actual_pickup_at      TIMESTAMPTZ,
  actual_delivery_at    TIMESTAMPTZ,
  pod_signature_url     VARCHAR(500),
  pod_photo_url         VARCHAR(500),
  pod_notes             TEXT,
  failure_reason        VARCHAR(255),
  failed_attempts       SMALLINT     NOT NULL DEFAULT 0,
  notes                 TEXT,
  created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_shipments_org_id ON shipments(org_id);
CREATE INDEX idx_shipments_tracking ON shipments(tracking_number);
CREATE INDEX idx_shipments_status ON shipments(status);
CREATE INDEX idx_shipments_created_at ON shipments(created_at DESC);
CREATE INDEX idx_shipments_active ON shipments(org_id, status)
  WHERE status NOT IN ('delivered', 'cancelled', 'failed');
CREATE TRIGGER trg_shipments_updated_at BEFORE UPDATE ON shipments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── tracking_tokens (QA-required entity) ─────────────────────────────────────
CREATE TABLE tracking_tokens (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id  UUID         NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  token_hash   VARCHAR(255) NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ,
  access_count INTEGER      NOT NULL DEFAULT 0,
  is_revoked   BOOLEAN      NOT NULL DEFAULT FALSE
);
CREATE INDEX idx_tracking_tokens_token_hash ON tracking_tokens(token_hash);
CREATE INDEX idx_tracking_tokens_shipment_id ON tracking_tokens(shipment_id);

-- ── pod_submissions (QA-required entity) ─────────────────────────────────────
CREATE TABLE pod_submissions (
  id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id         UUID         NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  driver_id           UUID         NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  submitted_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  photo_urls          JSONB        NOT NULL DEFAULT '[]',
  signature_url       VARCHAR(500),
  gps_lat             NUMERIC(10,7),
  gps_lng             NUMERIC(10,7),
  recipient_name      VARCHAR(200),
  recipient_notes     TEXT,
  client_confirmed_at TIMESTAMPTZ
);
CREATE INDEX idx_pod_submissions_shipment_id ON pod_submissions(shipment_id);

-- ── routes ───────────────────────────────────────────────────────────────────
CREATE TABLE routes (
  id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                  UUID          NOT NULL REFERENCES organizations(id),
  shipment_id             UUID          NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  vehicle_id              UUID          REFERENCES vehicles(id) ON DELETE SET NULL,
  driver_id               UUID          REFERENCES drivers(id) ON DELETE SET NULL,
  status                  VARCHAR(50)   NOT NULL DEFAULT 'planned',
  waypoints               JSONB         NOT NULL DEFAULT '[]',
  distance_km             NUMERIC(10,3),
  estimated_duration_min  INTEGER,
  actual_duration_min     INTEGER,
  optimized_at            TIMESTAMPTZ,
  polyline_encoded        TEXT,
  started_at              TIMESTAMPTZ,
  completed_at            TIMESTAMPTZ,
  created_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_routes_shipment_id ON routes(shipment_id);
CREATE INDEX idx_routes_status ON routes(status);
CREATE TRIGGER trg_routes_updated_at BEFORE UPDATE ON routes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── location_pings (TimescaleDB hypertable) ───────────────────────────────────
CREATE TABLE location_pings (
  id          BIGSERIAL,
  vehicle_id  UUID          NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  org_id      UUID          NOT NULL,
  lat         NUMERIC(10,7) NOT NULL,
  lng         NUMERIC(10,7) NOT NULL,
  altitude_m  NUMERIC(8,2),
  speed_kmh   NUMERIC(6,2),
  heading     SMALLINT      CHECK (heading >= 0 AND heading < 360),
  accuracy_m  NUMERIC(6,2),
  source      VARCHAR(30)   NOT NULL DEFAULT 'gps',
  extra       JSONB         NOT NULL DEFAULT '{}',
  timestamp   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, timestamp)
);

SELECT create_hypertable('location_pings', 'timestamp', chunk_time_interval => INTERVAL '1 day');
SELECT add_compression_policy('location_pings', INTERVAL '7 days');
SELECT add_retention_policy('location_pings', INTERVAL '1 year');

CREATE INDEX idx_location_pings_vehicle_time ON location_pings(vehicle_id, timestamp DESC);

-- ── alerts & alert_rules ──────────────────────────────────────────────────────
CREATE TABLE alert_rules (
  id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID         NOT NULL REFERENCES organizations(id),
  name          VARCHAR(255) NOT NULL,
  type          VARCHAR(80)  NOT NULL,
  conditions    JSONB        NOT NULL,
  severity      VARCHAR(20)  NOT NULL DEFAULT 'warning',
  notify_roles  TEXT[]       NOT NULL DEFAULT '{}',
  notify_emails TEXT[]       NOT NULL DEFAULT '{}',
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE alerts (
  id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID         NOT NULL REFERENCES organizations(id),
  rule_id         UUID         REFERENCES alert_rules(id) ON DELETE SET NULL,
  vehicle_id      UUID         REFERENCES vehicles(id) ON DELETE SET NULL,
  driver_id       UUID         REFERENCES drivers(id) ON DELETE SET NULL,
  shipment_id     UUID         REFERENCES shipments(id) ON DELETE SET NULL,
  type            VARCHAR(80)  NOT NULL,
  severity        VARCHAR(20)  NOT NULL DEFAULT 'warning',
  title           VARCHAR(255) NOT NULL,
  message         TEXT         NOT NULL,
  context         JSONB        NOT NULL DEFAULT '{}',
  status          VARCHAR(30)  NOT NULL DEFAULT 'open',
  acknowledged_by UUID         REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  resolved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_alerts_org_status ON alerts(org_id, status);
CREATE INDEX idx_alerts_severity ON alerts(severity);
CREATE INDEX idx_alerts_created_at ON alerts(created_at DESC);

-- ── events (append-only audit log) ───────────────────────────────────────────
CREATE TABLE events (
  id          BIGSERIAL    PRIMARY KEY,
  org_id      UUID         NOT NULL,
  actor_id    UUID,
  actor_role  VARCHAR(50),
  actor_ip    INET,
  action      VARCHAR(100) NOT NULL,
  entity_type VARCHAR(80)  NOT NULL,
  entity_id   UUID,
  before_state JSONB,
  after_state  JSONB,
  metadata    JSONB        NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_events_org_id ON events(org_id);
CREATE INDEX idx_events_entity ON events(entity_type, entity_id);
CREATE INDEX idx_events_created_at ON events(created_at DESC);

-- ── maintenance_records ───────────────────────────────────────────────────────
CREATE TABLE maintenance_records (
  id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              UUID          NOT NULL REFERENCES organizations(id),
  vehicle_id          UUID          NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  type                VARCHAR(80)   NOT NULL,
  description         TEXT          NOT NULL,
  status              VARCHAR(30)   NOT NULL DEFAULT 'scheduled',
  odometer_at_service NUMERIC(12,2),
  service_date        DATE          NOT NULL,
  completed_date      DATE,
  next_service_date   DATE,
  next_service_km     NUMERIC(12,2),
  cost                NUMERIC(10,2),
  currency            VARCHAR(3)    NOT NULL DEFAULT 'USD',
  vendor_name         VARCHAR(255),
  parts_used          JSONB         NOT NULL DEFAULT '[]',
  notes               TEXT,
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_maintenance_vehicle_id ON maintenance_records(vehicle_id);
CREATE INDEX idx_maintenance_status ON maintenance_records(status);
CREATE TRIGGER trg_maintenance_updated_at BEFORE UPDATE ON maintenance_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── geofences ─────────────────────────────────────────────────────────────────
CREATE TABLE geofences (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID          NOT NULL REFERENCES organizations(id),
  name        VARCHAR(255)  NOT NULL,
  description TEXT,
  type        VARCHAR(50)   NOT NULL DEFAULT 'zone',
  is_active   BOOLEAN       NOT NULL DEFAULT TRUE,
  boundary    GEOMETRY(POLYGON, 4326) NOT NULL,
  metadata    JSONB         NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_geofences_org_id ON geofences(org_id);
CREATE INDEX idx_geofences_boundary ON geofences USING GIST(boundary);
