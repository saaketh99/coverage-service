import { query } from "./client.js";

export interface PincodeRow {
  pincode:     string;
  district_id: string;
  city:        string;
  state:       string;
}

export interface AppPickupRow {
  app_id: string;
}

export interface AppDeliveryRow {
  app_id: string;
}

export interface DpRow {
  dp_id: string;
}

export interface DispatchRow {
  schedule_id:   string;
  uap_lane_id:   string;
  uap_id:        string;
  uap_name:      string;
  uap_type:      "BUS" | "RAIL";
  dispatch_time: string;
  cutoff_time:   string;
  daily_capacity: number;
  lane_id:       string;
  origin_district:      string;
  destination_district: string;
}

export interface SuspensionRow {
  uap_lane_id:    string;
  uap_name:       string;
  reason_code:    string;
  notes:          string | null;
}

export interface MetroRow {
  district_id: string;
}

// ── Pincode lookup ────────────────────────────────────────────────────────────

export async function getPincode(pincode: string): Promise<PincodeRow | null> {
  const r = await query<PincodeRow>(
    "SELECT pincode, district_id, city, state FROM pincode WHERE pincode = $1 LIMIT 1",
    [pincode]
  );
  return r.rows[0] ?? null;
}

// ── LEG 1: Pickup — APP at origin pincode? ────────────────────────────────────

export async function getPickupApps(pincode: string): Promise<AppPickupRow[]> {
  const r = await query<AppPickupRow>(
    "SELECT app_id FROM app_pickup_pincode WHERE pincode = $1",
    [pincode]
  );
  return r.rows;
}


export async function getEligibleDispatches(
  originDistrict:      string,
  destinationDistrict: string,
  dayOfWeek:           number,   // 0=Sun … 6=Sat
  checkDate:           string    // YYYY-MM-DD
): Promise<DispatchRow[]> {
  const r = await query<DispatchRow>(`
    SELECT
      ds.schedule_id,
      ul.uap_lane_id,
      ul.uap_id,
      u.name           AS uap_name,
      u.type           AS uap_type,
      ds.dispatch_time,
      ds.cutoff_time,
      ul.daily_capacity,
      l.lane_id,
      l.origin_district,
      l.destination_district
    FROM   dispatch_schedule ds
    JOIN   uap_lane ul ON ul.uap_lane_id   = ds.uap_lane_id
    JOIN   lane l      ON l.lane_id        = ul.lane_id
    JOIN   uap u       ON u.uap_id         = ul.uap_id
    WHERE  l.origin_district      = $1
      AND  l.destination_district = $2
      AND  ul.status              = 'active'
      AND  u.status               = 'active'
      AND  ds.day_of_week         = $3
      AND  NOT EXISTS (
        SELECT 1
        FROM   uap_lane_suspension s
        WHERE  s.uap_lane_id     = ul.uap_lane_id
          AND  s.suspension_date = $4::date
          AND  s.lifted_at       IS NULL
      )
    ORDER BY ds.dispatch_time ASC
  `, [originDistrict, destinationDistrict, dayOfWeek, checkDate]);

  return r.rows;
}

export async function getSuspendedLanes(
  originDistrict:      string,
  destinationDistrict: string,
  checkDate:           string
): Promise<SuspensionRow[]> {
  const r = await query<SuspensionRow>(`
    SELECT ul.uap_lane_id, u.name AS uap_name, s.reason_code, s.notes
    FROM   uap_lane_suspension s
    JOIN   uap_lane ul ON ul.uap_lane_id = s.uap_lane_id
    JOIN   uap u       ON u.uap_id       = ul.uap_id
    JOIN   lane l      ON l.lane_id      = ul.lane_id
    WHERE  l.origin_district      = $1
      AND  l.destination_district = $2
      AND  s.suspension_date      = $3::date
      AND  s.lifted_at            IS NULL
  `, [originDistrict, destinationDistrict, checkDate]);

  return r.rows;
}

export async function laneExists(
  originDistrict:      string,
  destinationDistrict: string
): Promise<boolean> {
  const r = await query<{ cnt: string }>(`
    SELECT COUNT(*) AS cnt
    FROM   uap_lane ul
    JOIN   lane l ON l.lane_id = ul.lane_id
    WHERE  l.origin_district      = $1
      AND  l.destination_district = $2
      AND  ul.status              = 'active'
  `, [originDistrict, destinationDistrict]);

  return parseInt(r.rows[0]?.cnt ?? "0", 10) > 0;
}

export async function getDeliveryDps(pincode: string): Promise<DpRow[]> {
  const r = await query<DpRow>(
    "SELECT dp_id FROM dp_pincode WHERE pincode = $1",
    [pincode]
  );
  return r.rows;
}

export async function getDeliveryApps(pincode: string): Promise<AppDeliveryRow[]> {
  const r = await query<AppDeliveryRow>(
    "SELECT app_id FROM app_delivery_pincode WHERE pincode = $1",
    [pincode]
  );
  return r.rows;
}

export async function isMetroDistrict(districtId: string): Promise<boolean> {
  const r = await query<MetroRow>(
    "SELECT district_id FROM metro_district WHERE district_id = $1 LIMIT 1",
    [districtId]
  );
  return (r.rowCount ?? 0) > 0;
}

export interface SuspensionInput {
  uapLaneId:   string;
  date:        string;
  reasonCode:  string;
  notes?:      string | undefined;
}

export async function createSuspension(input: SuspensionInput): Promise<{
  already_suspended: boolean;
  suspension_id?:    string | undefined;
}> {
  const existing = await query<{ suspension_id: string }>(`
    SELECT suspension_id FROM uap_lane_suspension
    WHERE uap_lane_id     = $1
      AND suspension_date = $2::date
      AND lifted_at       IS NULL
  `, [input.uapLaneId, input.date]);

  if ((existing.rowCount ?? 0) > 0) {
    return { already_suspended: true, suspension_id: existing.rows[0]?.suspension_id ?? undefined };
  }

  const r = await query<{ suspension_id: string }>(`
    INSERT INTO uap_lane_suspension (uap_lane_id, suspension_date, reason_code, notes)
    VALUES ($1, $2::date, $3, $4)
    RETURNING suspension_id
  `, [input.uapLaneId, input.date, input.reasonCode, input.notes ?? null]);

  return { already_suspended: false, suspension_id: r.rows[0]?.suspension_id ?? undefined };
}

export async function liftSuspension(
  uapLaneId: string,
  date:      string
): Promise<boolean> {
  const r = await query(`
    UPDATE uap_lane_suspension
    SET    lifted_at = NOW()
    WHERE  uap_lane_id     = $1
      AND  suspension_date = $2::date
      AND  lifted_at       IS NULL
  `, [uapLaneId, date]);

  return (r.rowCount ?? 0) > 0;
}

export async function getActiveSuspensions(date: string) {
  const r = await query(`
    SELECT s.suspension_id, s.uap_lane_id, u.name AS uap_name,
           l.origin_district, l.destination_district,
           s.reason_code, s.notes, s.created_at
    FROM   uap_lane_suspension s
    JOIN   uap_lane ul ON ul.uap_lane_id = s.uap_lane_id
    JOIN   uap u       ON u.uap_id       = ul.uap_id
    JOIN   lane l      ON l.lane_id      = ul.lane_id
    WHERE  s.suspension_date = $1::date
      AND  s.lifted_at       IS NULL
    ORDER BY l.origin_district, l.destination_district
  `, [date]);

  return r.rows;
}


export async function getNetworkOverview() {
  const lanes = await query(`
    SELECT l.lane_id, l.origin_district, l.destination_district,
           u.name AS uap_name, u.type AS uap_type,
           ul.daily_capacity, ul.status,
           COUNT(ds.schedule_id) AS weekly_dispatches
    FROM   lane l
    JOIN   uap_lane ul ON ul.lane_id  = l.lane_id
    JOIN   uap u       ON u.uap_id    = ul.uap_id
    LEFT JOIN dispatch_schedule ds ON ds.uap_lane_id = ul.uap_lane_id
    GROUP  BY l.lane_id, ul.uap_lane_id, u.name, u.type
    ORDER  BY l.origin_district, l.destination_district
  `);

  const apps = await query(`
    SELECT ap.app_id,
           COUNT(DISTINCT ap.pincode) AS pickup_pincodes,
           COUNT(DISTINCT ad.pincode) AS delivery_pincodes
    FROM   app_pickup_pincode ap
    LEFT JOIN app_delivery_pincode ad ON ad.app_id = ap.app_id
    GROUP  BY ap.app_id
  `);

  const dps = await query(`
    SELECT dp_id, COUNT(pincode) AS pincodes_covered
    FROM   dp_pincode
    GROUP  BY dp_id
  `);

  return { lanes: lanes.rows, app_partners: apps.rows, dp_partners: dps.rows };
}
