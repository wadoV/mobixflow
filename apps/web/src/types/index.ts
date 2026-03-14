// ─── Enums ────────────────────────────────────────────────────────────────────

export type UserRole = 'SUPER_ADMIN' | 'ORG_ADMIN' | 'DISPATCHER' | 'DRIVER' | 'CLIENT'

export type ShipmentStatus =
  | 'pending'
  | 'confirmed'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'failed'
  | 'cancelled'

export type VehicleStatus =
  | 'idle'
  | 'in_transit'
  | 'maintenance'
  | 'decommissioned'

export type DriverStatus = 'available' | 'on_duty' | 'off_duty' | 'suspended'

export type AlertSeverity = 'info' | 'warning' | 'critical'

// ─── Core Entities ────────────────────────────────────────────────────────────

export interface Organization {
  id:           string
  name:         string
  slug:         string
  plan:         'starter' | 'growth' | 'enterprise'
  status:       'active' | 'suspended' | 'cancelled'
  max_vehicles: number
  max_users:    number
  created_at:   string
}

export interface User {
  id:               string
  org_id:           string
  email:            string
  role:             UserRole
  first_name:       string
  last_name:        string
  phone?:           string
  avatar_url?:      string
  timezone:         string
  preferred_locale: string
  is_active:        boolean
  last_login_at?:   string
  mfa_enabled:      boolean
  created_at:       string
  updated_at:       string
}

export interface Vehicle {
  id:               string
  org_id:           string
  plate_number:     string
  vin?:             string
  type:             'sedan' | 'van' | 'truck' | 'refrigerated' | 'motorcycle'
  make?:            string
  model?:           string
  year?:            number
  color?:           string
  capacity_kg?:     number
  capacity_m3?:     number
  fuel_type:        'diesel' | 'petrol' | 'electric' | 'hybrid' | 'cng'
  status:           VehicleStatus
  current_driver_id?: string
  current_lat?:     number
  current_lng?:     number
  last_ping_at?:    string
  odometer_km:      number
  health_score?:    number          // from ML service
  health_alert_level?: 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'CRITICAL'
  created_at:       string
  updated_at:       string
}

export interface Driver {
  id:                 string
  user_id:            string
  org_id:             string
  license_number:     string
  license_class?:     string
  license_expiry:     string
  license_country:    string
  status:             DriverStatus
  current_vehicle_id?: string
  rating?:            number
  total_trips:        number
  total_km:           number
  // Nested from join
  user?:              Pick<User, 'first_name' | 'last_name' | 'email' | 'phone' | 'avatar_url'>
  created_at:         string
  updated_at:         string
}

export interface ShipmentItem {
  id:             string
  shipment_id:    string
  description:    string
  sku?:           string
  quantity:       number
  unit:           string
  weight_kg?:     number
  length_cm?:     number
  width_cm?:      number
  height_cm?:     number
  declared_value?: number
  currency:       string
  is_hazmat:      boolean
}

export interface Shipment {
  id:                  string
  org_id:              string
  tracking_number:     string
  status:              ShipmentStatus
  priority:            'standard' | 'express' | 'critical'
  client_id?:          string
  dispatcher_id?:      string
  assigned_vehicle_id?: string
  assigned_driver_id?: string
  // Origin
  origin_address:      string
  origin_city:         string
  origin_country:      string
  origin_postal_code?: string
  origin_lat?:         number
  origin_lng?:         number
  origin_contact_name?: string
  origin_contact_phone?: string
  // Destination
  dest_address:        string
  dest_city:           string
  dest_country:        string
  dest_lat?:           number
  dest_lng?:           number
  dest_contact_name?:  string
  dest_contact_phone?: string
  // Cargo
  total_weight_kg?:    number
  total_volume_m3?:    number
  declared_value?:     number
  currency:            string
  requires_signature:  boolean
  is_fragile:          boolean
  requires_refrigeration: boolean
  // Timing
  pickup_window_start?: string
  pickup_window_end?:   string
  estimated_delivery?:  string
  actual_pickup_at?:    string
  actual_delivery_at?:  string
  // ETA from ML (enriched client-side)
  eta_lower_bound?:     string
  eta_upper_bound?:     string
  eta_confidence?:      number
  delay_risk_score?:    number
  // POD
  pod_signature_url?:  string
  pod_photo_url?:      string
  pod_notes?:          string
  // Nested
  items?:              ShipmentItem[]
  assigned_driver?:    Pick<Driver, 'id'> & { full_name: string }
  assigned_vehicle?:   Pick<Vehicle, 'id' | 'plate_number' | 'type'>
  events?:             AuditEvent[]
  notes?:              string
  created_at:          string
  updated_at:          string
}

export interface Waypoint {
  seq:                number
  label:              string
  lat:                number
  lng:                number
  address:            string
  type:               'pickup' | 'delivery' | 'waypoint'
  eta?:               string
  ata?:               string
  time_window_met?:   boolean
  shipment_item_ids?: string[]
}

export interface Route {
  id:                   string
  org_id:               string
  shipment_id:          string
  vehicle_id?:          string
  driver_id?:           string
  status:               'planned' | 'active' | 'completed' | 'cancelled'
  waypoints:            Waypoint[]
  distance_km?:         number
  estimated_duration_min?: number
  actual_duration_min?: number
  optimized_at?:        string
  polyline_encoded?:    string
  started_at?:          string
  completed_at?:        string
  created_at:           string
  updated_at:           string
}

export interface Alert {
  id:               string
  org_id:           string
  rule_id?:         string
  vehicle_id?:      string
  driver_id?:       string
  shipment_id?:     string
  type:             string
  severity:         AlertSeverity
  title:            string
  message:          string
  context:          Record<string, unknown>
  status:           'open' | 'acknowledged' | 'resolved' | 'suppressed'
  acknowledged_by?: string
  acknowledged_at?: string
  resolved_at?:     string
  created_at:       string
}

export interface AuditEvent {
  id:          number
  actor_id?:   string
  actor_role?: string
  action:      string
  entity_type: string
  entity_id?:  string
  created_at:  string
}

export interface KPIData {
  id:           string   // e.g. 'vehicles_active'
  label:        string
  value:        number
  unit?:        string
  trend?:       { value: number; label: string }
  sparkline?:   number[]
  icon:         string   // lucide icon name
  color_key:    'info' | 'success' | 'warning' | 'error' | 'primary' | 'secondary'
}

// ─── API Helpers ──────────────────────────────────────────────────────────────

export interface PaginatedResponse<T> {
  data:       T[]
  pagination: {
    page:  number
    limit: number
    total: number
    pages: number
  }
}

export interface ApiError {
  code:        string
  message:     string
  statusCode:  number
  details?:    unknown
}

export interface ShipmentFilters {
  status?:    ShipmentStatus
  priority?:  string
  driver_id?: string
  vehicle_id?: string
  search?:    string
  page?:      number
  limit?:     number
  dateRange?: { from: Date; to: Date }
}

export interface GeoPoint {
  lat:       number
  lng:       number
  timestamp?: string
}
