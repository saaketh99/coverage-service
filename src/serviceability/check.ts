import { query }                from "../db/client.js";
import {
  ServiceabilityResult,
  ServiceabilityPass,
  ServiceabilityFail,
  DispatchOption,
  DeliveryOption,
  FailReason,
} from "./types.js";

const DAYS = ["Sunday","Monday","Tuesday","Wednesday",
               "Thursday","Friday","Saturday"] as const;
export async function checkServiceability(
  originPincode:      string,
  destinationPincode: string,
  checkDate:          string   // YYYY-MM-DD
): Promise<ServiceabilityResult> {

  const started = performance.now();
  const elapsed = () => parseFloat((performance.now() - started).toFixed(2));

  const fail = (
    reason:     FailReason,
    failed_leg: ServiceabilityFail["failed_leg"],
    diagnostic: Record<string, unknown>
  ): ServiceabilityFail => ({
    serviceable: false, reason, failed_leg,
    latency_ms: elapsed(), diagnostic,
  });

  const originRow = await query<{
    pincode: string; district_id: string; city: string; state: string;
  }>(
    "SELECT pincode, district_id, city, state FROM pincode WHERE pincode = $1",
    [originPincode]
  );
  const destRow = await query<{
    pincode: string; district_id: string; city: string; state: string;
  }>(
    "SELECT pincode, district_id, city, state FROM pincode WHERE pincode = $1",
    [destinationPincode]
  );

  const origin = originRow.rows[0];
  const dest   = destRow.rows[0];

  if (!origin) return fail("INVALID_PINCODE", "pickup", {
    pincode: originPincode, message: "Origin pincode not found in master data",
  });
  if (!dest) return fail("INVALID_PINCODE", "delivery", {
    pincode: destinationPincode, message: "Destination pincode not found in master data",
  });

  const pickupResult = await query<{ app_id: string }>(
    "SELECT app_id FROM app_pickup_pincode WHERE pincode = $1",
    [originPincode]
  );

  if (pickupResult.rows.length === 0) {
    return fail("NO_PICKUP", "pickup", {
      origin_pincode: originPincode,
      origin_city:    origin.city,
      origin_district: origin.district_id,
      message: `No APP partner at ${origin.city} (${originPincode})`,
    });
  }

  const date     = new Date(checkDate);
  const dow      = date.getDay();  

  const dispatchResult = await query<{
    schedule_id:   string;
    uap_lane_id:   string;
    uap_name:      string;
    uap_type:      "BUS" | "RAIL";
    dispatch_time: string;
    cutoff_time:   string;
    daily_capacity: number;
  }>(`
    SELECT
      ds.schedule_id,
      ul.uap_lane_id,
      u.name    AS uap_name,
      u.type    AS uap_type,
      ds.dispatch_time,
      ds.cutoff_time,
      ul.daily_capacity
    FROM   dispatch_schedule  ds
    JOIN   uap_lane           ul ON ul.uap_lane_id = ds.uap_lane_id
    JOIN   lane               l  ON l.lane_id       = ul.lane_id
    JOIN   uap                u  ON u.uap_id         = ul.uap_id
    WHERE  l.origin_district      = $1
      AND  l.destination_district = $2
      AND  ul.status              = 'active'
      AND  u.status               = 'active'
      AND  ds.day_of_week         = $3
      AND  NOT EXISTS (
             SELECT 1 FROM uap_lane_suspension s
             WHERE  s.uap_lane_id     = ul.uap_lane_id
               AND  s.suspension_date = $4
               AND  s.lifted_at       IS NULL
           )
    ORDER BY ds.dispatch_time ASC
  `, [origin.district_id, dest.district_id, dow, checkDate]);

  if (dispatchResult.rows.length === 0) {
    const reason = await diagnoseMidMileFailure(
      origin.district_id, dest.district_id, dow, checkDate
    );
    return fail(reason.code, "mid_mile", {
      origin_district:      origin.district_id,
      destination_district: dest.district_id,
      check_date:           checkDate,
      day_of_week:          DAYS[dow],
      message:              reason.message,
      suspended_lanes:      reason.suspended,
    });
  }

  const metroResult = await query<{ district_id: string }>(
    "SELECT district_id FROM metro_district WHERE district_id = $1",
    [dest.district_id]
  );
  const isMetro = metroResult.rows.length > 0;

  const deliveryPartners: DeliveryOption[] = [];

  const dpResult = await query<{ dp_id: string }>(
    "SELECT dp_id FROM dp_pincode WHERE pincode = $1",
    [destinationPincode]
  );
  dpResult.rows.forEach(r => deliveryPartners.push({ dp_id: r.dp_id, type: "DP" }));

  if (isMetro) {
    const appDelResult = await query<{ app_id: string }>(
      "SELECT app_id FROM app_delivery_pincode WHERE pincode = $1",
      [destinationPincode]
    );
    appDelResult.rows.forEach(r =>
      deliveryPartners.push({ dp_id: r.app_id, type: "APP" })
    );
  }

  if (deliveryPartners.length === 0) {
    return fail("NO_DELIVERY", "delivery", {
      destination_pincode:  destinationPincode,
      destination_city:     dest.city,
      destination_district: dest.district_id,
      is_metro:             isMetro,
      message: isMetro
        ? `No APP or DP at ${dest.city} (${destinationPincode})`
        : `No DP at ${dest.city} (${destinationPincode}) — non-metro, DP only`,
    });
  }

  const dispatches: DispatchOption[] = dispatchResult.rows.map(r => ({
    schedule_id:   r.schedule_id,
    uap_lane_id:   r.uap_lane_id,
    uap_name:      r.uap_name,
    uap_type:      r.uap_type,
    dispatch_time: r.dispatch_time,
    cutoff_time:   r.cutoff_time,
    capacity:      r.daily_capacity,
  }));

  const result: ServiceabilityPass = {
    serviceable: true,
    latency_ms:  elapsed(),
    origin: {
      pincode:  originPincode,
      city:     origin.city,
      district: origin.district_id,
      state:    origin.state,
    },
    destination: {
      pincode:  destinationPincode,
      city:     dest.city,
      district: dest.district_id,
      state:    dest.state,
      is_metro: isMetro,
    },
    legs: {
      pickup: {
        status: "OK",
        apps:   pickupResult.rows.map(r => r.app_id),
        count:  pickupResult.rows.length,
      },
      mid_mile: {
        status:     "OK",
        dispatches,
        count:      dispatches.length,
      },
      delivery: {
        status:   "OK",
        partners: deliveryPartners,
        count:    deliveryPartners.length,
        is_metro: isMetro,
      },
    },
    candidate_triple: {
      pickup_apps:         pickupResult.rows.map(r => r.app_id),
      eligible_dispatches: dispatches.map(d => d.schedule_id),
      delivery_partners:   deliveryPartners,
    },
  };

  return result;
}

async function diagnoseMidMileFailure(
  originDistrict:      string,
  destinationDistrict: string,
  dow:                 number,
  checkDate:           string
): Promise<{ code: FailReason; message: string; suspended: unknown[] }> {

  const laneCheck = await query<{ cnt: string }>(`
    SELECT COUNT(*)::text AS cnt
    FROM   uap_lane ul
    JOIN   lane l ON l.lane_id = ul.lane_id
    WHERE  l.origin_district = $1 AND l.destination_district = $2
      AND  ul.status = 'active'
  `, [originDistrict, destinationDistrict]);

  const laneCount = parseInt(laneCheck.rows[0]?.cnt ?? "0", 10);

  const suspCheck = await query<{
    uap_name: string; reason_code: string; notes: string | null;
  }>(`
    SELECT u.name AS uap_name, s.reason_code, s.notes
    FROM   uap_lane_suspension s
    JOIN   uap_lane ul ON ul.uap_lane_id = s.uap_lane_id
    JOIN   uap u       ON u.uap_id       = ul.uap_id
    JOIN   lane l      ON l.lane_id      = ul.lane_id
    WHERE  l.origin_district = $1 AND l.destination_district = $2
      AND  s.suspension_date = $3 AND s.lifted_at IS NULL
  `, [originDistrict, destinationDistrict, checkDate]);

  if (laneCount > 0 && suspCheck.rows.length > 0) {
    return {
      code:      "LANE_SUSPENDED",
      message:   "Lane exists but suspended today — UAP agent reported an issue",
      suspended: suspCheck.rows,
    };
  }

  if (laneCount > 0) {
    const DAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
    return {
      code:      "NO_SCHEDULE",
      message:   `Lane exists but no dispatch scheduled on ${DAYS[dow] ?? ""}`,
      suspended: [],
    };
  }

  return {
    code:      "NO_LANE",
    message:   `No active UAP route from ${originDistrict} to ${destinationDistrict}`,
    suspended: [],
  };
}
