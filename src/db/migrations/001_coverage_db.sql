CREATE TABLE IF NOT EXISTS pincode (
  pincode     TEXT PRIMARY KEY,
  district_id TEXT NOT NULL,
  city        TEXT NOT NULL,
  state       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metro_district (
  district_id   TEXT PRIMARY KEY,
  district_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS uap (
  uap_id TEXT PRIMARY KEY,
  name   TEXT NOT NULL,
  type   TEXT NOT NULL CHECK (type IN ('BUS', 'RAIL')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive'))
);

CREATE TABLE IF NOT EXISTS lane (
  lane_id              TEXT PRIMARY KEY,
  origin_district      TEXT NOT NULL,
  destination_district TEXT NOT NULL,
  UNIQUE (origin_district, destination_district)
);

CREATE TABLE IF NOT EXISTS uap_lane (
  uap_lane_id    TEXT PRIMARY KEY,
  uap_id         TEXT NOT NULL REFERENCES uap(uap_id),
  lane_id        TEXT NOT NULL REFERENCES lane(lane_id),
  daily_capacity INTEGER NOT NULL CHECK (daily_capacity > 0),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive'))
);

CREATE TABLE IF NOT EXISTS dispatch_schedule (
  schedule_id   TEXT PRIMARY KEY,
  uap_lane_id   TEXT NOT NULL REFERENCES uap_lane(uap_lane_id),
  day_of_week   INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0=Sun
  dispatch_time TEXT NOT NULL,   -- HH:MM
  cutoff_time   TEXT NOT NULL    -- HH:MM
);

CREATE TABLE IF NOT EXISTS app_pickup_pincode (
  app_id  TEXT NOT NULL,
  pincode TEXT NOT NULL REFERENCES pincode(pincode),
  PRIMARY KEY (app_id, pincode)
);

CREATE TABLE IF NOT EXISTS app_delivery_pincode (
  app_id  TEXT NOT NULL,
  pincode TEXT NOT NULL REFERENCES pincode(pincode),
  PRIMARY KEY (app_id, pincode)
);

CREATE TABLE IF NOT EXISTS dp_pincode (
  dp_id   TEXT NOT NULL,
  pincode TEXT NOT NULL REFERENCES pincode(pincode),
  PRIMARY KEY (dp_id, pincode)
);

CREATE TABLE IF NOT EXISTS uap_lane_suspension (
  suspension_id   TEXT PRIMARY KEY,
  uap_lane_id     TEXT NOT NULL REFERENCES uap_lane(uap_lane_id),
  suspension_date TEXT NOT NULL,   -- YYYY-MM-DD
  reason_code     TEXT NOT NULL CHECK (reason_code IN (
                    'BUS_BROKEN', 'DRIVER_UNAVAILABLE', 'WEATHER',
                    'STRIKE', 'ROUTE_BLOCKED', 'OTHER'
                  )),
  notes           TEXT,
  lifted_at       TEXT,            -- NULL = still suspended
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (uap_lane_id, suspension_date)
);

-- v2 RESERVED — zero reads/writes in v1
CREATE TABLE IF NOT EXISTS uap_reliability (
  uap_lane_id          TEXT NOT NULL REFERENCES uap_lane(uap_lane_id),
  window_start         TEXT NOT NULL,
  rolling_success_rate REAL,
  on_time_rate         REAL,
  sample_size          INTEGER,
  PRIMARY KEY (uap_lane_id, window_start)
);

CREATE INDEX IF NOT EXISTS idx_pincode_district
  ON pincode (district_id);

CREATE INDEX IF NOT EXISTS idx_app_pickup_pincode
  ON app_pickup_pincode (pincode);

CREATE INDEX IF NOT EXISTS idx_app_delivery_pincode
  ON app_delivery_pincode (pincode);

CREATE INDEX IF NOT EXISTS idx_dp_pincode
  ON dp_pincode (pincode);

CREATE INDEX IF NOT EXISTS idx_uap_lane_active
  ON uap_lane (lane_id) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_suspension_active
  ON uap_lane_suspension (uap_lane_id, suspension_date)
  WHERE lifted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_dispatch_schedule
  ON dispatch_schedule (uap_lane_id, day_of_week);
