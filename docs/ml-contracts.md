# MOBIXFLOW — ML Service API Contracts

All ML services communicate over internal HTTP (mTLS via Istio). Authentication uses service-to-service API keys passed in the `X-Service-Token` header.

---

## 1. Route Optimization

### Dispatch job

```
POST /ml/jobs/route-optimize
X-Service-Token: <internal-service-token>
Content-Type: application/json
```

**Request:**
```json
{
  "job_id": "uuid",
  "org_id": "uuid",
  "depot": {
    "id": "string",
    "lat": 40.7128,
    "lng": -74.0060,
    "open_time": "08:00",
    "close_time": "20:00"
  },
  "stops": [
    {
      "stop_id": "uuid",
      "lat": 40.7580,
      "lng": -73.9855,
      "demand_kg": 45.5,
      "demand_volume_m3": 0.12,
      "time_window_open": "2026-03-15T09:00:00Z",
      "time_window_close": "2026-03-15T12:00:00Z",
      "service_duration_minutes": 15,
      "requirements": ["refrigerated"],
      "priority_tier": 1
    }
  ],
  "vehicles": [
    {
      "vehicle_id": "uuid",
      "capacity_kg": 20000,
      "capacity_volume_m3": 40,
      "current_lat": 40.7128,
      "current_lng": -74.0060,
      "driver_hos_remaining_minutes": 480,
      "fuel_type": "diesel",
      "restrictions": []
    }
  ],
  "constraints": {
    "max_solver_time_seconds": 30,
    "objective_weights": {
      "distance": 0.4,
      "time": 0.4,
      "fuel": 0.2
    }
  }
}
```

**Response `202 Accepted`:**
```json
{
  "job_id": "uuid",
  "status": "queued",
  "estimated_completion_seconds": 15,
  "poll_url": "/ml/jobs/uuid"
}
```

### Poll result

```
GET /ml/jobs/:job_id
X-Service-Token: <internal-service-token>
```

**Response `200 OK` (when complete):**
```json
{
  "job_id": "uuid",
  "status": "completed",
  "solver_status": "OPTIMAL",
  "solve_time_ms": 2340,
  "routes": [
    {
      "vehicle_id": "uuid",
      "total_distance_km": 142.3,
      "total_duration_minutes": 387,
      "carbon_kg_co2": 48.6,
      "stops": [
        {
          "sequence": 1,
          "stop_id": "uuid",
          "eta": "2026-03-15T09:45:00Z",
          "time_window_met": true
        }
      ],
      "polyline_encoded": "string"
    }
  ],
  "savings_report": {
    "baseline_distance_km": 174.0,
    "optimized_distance_km": 142.3,
    "distance_saved_pct": 18.2,
    "cost_saved_usd": 57.60
  }
}
```

**Latency SLA:** Async. Job queued within 200ms. Result within 30 seconds for ≤50 stops.

---

## 2. ETA Prediction

```
POST /ml/eta
X-Service-Token: <internal-service-token>
Content-Type: application/json
```

**Request:**
```json
{
  "shipment_id": "uuid",
  "route_id": "uuid",
  "current_location": { "lat": 40.6501, "lng": -73.9496 },
  "remaining_distance_km": 38.4,
  "stops_completed": 3,
  "stops_remaining": 2,
  "cumulative_delay_minutes": 8,
  "driver_id": "uuid",
  "vehicle_type": "truck",
  "hour_of_day": 14,
  "day_of_week": 1,
  "traffic_severity_score": 0.42,
  "weather_severity_score": 0.1
}
```

**Response `200 OK`:**
```json
{
  "shipment_id": "uuid",
  "eta": "2026-03-15T16:30:00Z",
  "eta_lower_bound": "2026-03-15T16:15:00Z",
  "eta_upper_bound": "2026-03-15T16:50:00Z",
  "confidence": 0.84,
  "delay_risk_score": 42,
  "model_version": "eta-model-v1.2.0",
  "computed_at": "2026-03-15T14:22:05Z"
}
```

**Latency SLA:** Synchronous. p95 < 80ms.
**Cache key:** `ml:eta:{shipmentId}` — TTL 30s. Invalidated on status change.

---

## 3. Vehicle Health Score

```
POST /ml/health
X-Service-Token: <internal-service-token>
Content-Type: application/json
```

**Request:**
```json
{
  "vehicle_id": "uuid",
  "odometer_km": 84220,
  "km_since_last_service": 6800,
  "vehicle_age_years": 2.4,
  "days_since_oil_change": 62,
  "engine_coolant_temp_spikes_7d": 3,
  "battery_voltage_trend_14d": -0.08,
  "harsh_braking_per_100km_30d": 2.1,
  "harsh_accel_per_100km_30d": 1.8,
  "idle_hours_7d": 4.2,
  "dtc_fault_codes_active": 0,
  "tire_pressure_deviation_pct": 4.5
}
```

**Response `200 OK`:**
```json
{
  "vehicle_id": "uuid",
  "overall_health_score": 61,
  "alert_level": "ORANGE",
  "component_scores": {
    "engine": 58,
    "brakes": 72,
    "transmission": 81,
    "tires": 64,
    "electrical": 88,
    "cooling_system": 51
  },
  "top_risk_factors": [
    "Coolant temperature exceeded threshold 3× in last 7 days",
    "6,800 km since last service (recommended: 8,000 km max interval)"
  ],
  "recommended_action": "Schedule cooling system inspection within 5 days",
  "failure_probability_30d": 0.34,
  "model_version": "maintenance-model-v1.0.0",
  "computed_at": "2026-03-15T00:00:00Z"
}
```

**Latency SLA:** Synchronous. p95 < 150ms.
**Cache key:** `ml:health:{vehicleId}` — TTL 5 minutes. Scored nightly via batch job.

---

## 4. Anomaly Detection

```
POST /ml/anomaly
X-Service-Token: <internal-service-token>
Content-Type: application/json
```

**Request:**
```json
{
  "vehicle_id": "uuid",
  "org_id": "uuid",
  "shipment_id": "uuid",
  "event_type": "route_deviation",
  "current_location": { "lat": 40.6892, "lng": -74.0445 },
  "planned_route_corridor_meters": 500,
  "deviation_meters": 1240,
  "consecutive_off_route_pings": 8,
  "stop_duration_minutes": 22,
  "time_of_day_hour": 23,
  "location_zone_type": "industrial",
  "driver_communication_silence_minutes": 35
}
```

**Response `200 OK`:**
```json
{
  "anomaly_score": 0.87,
  "anomaly_type": "cargo_theft_risk",
  "pattern_matched": "classic_hijack",
  "confidence": 0.82,
  "recommended_action": "escalate_to_security",
  "alert_severity": "critical",
  "model_version": "anomaly-model-v0.9.0"
}
```

**Latency SLA:** Synchronous. p95 < 200ms.
**Trigger:** Called by the geofence/anomaly BullMQ worker on every location ping that matches a deviation threshold.

---

## Error Responses

All ML endpoints return RFC 7807 errors:

```json
{
  "type": "https://ml.mobixflow.io/errors/model-unavailable",
  "title": "Model Unavailable",
  "status": 503,
  "detail": "ETA model is currently retraining. Fallback heuristic applied.",
  "fallback_used": true,
  "retry_after_seconds": 120
}
```

The Core API **must** implement a fallback for all ML endpoints: if the ML service returns 503 or times out (>500ms), use the statistical baseline (median historical delivery time) and log the fallback event.
