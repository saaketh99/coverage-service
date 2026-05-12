import { FastifyInstance } from "fastify";
import { checkServiceability } from "../coverage/check.js";
import { query } from "../db/client.js";
import { randomUUID } from "crypto";

export async function coverageRoutes(app: FastifyInstance): Promise<void> {

  app.get<{
    Querystring: { from: string; to: string; date?: string };
  }>("/check", {
    schema: {
      querystring: {
        type:     "object",
        required: ["from", "to"],
        properties: {
          from: { type: "string", minLength: 6, maxLength: 6 },
          to:   { type: "string", minLength: 6, maxLength: 6 },
          date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        },
      },
    },
  }, async (req, reply) => {
    const { from, to, date } = req.query;
    const checkDate = date ?? new Date().toISOString().slice(0, 10);
    const result    = await checkServiceability(from, to, checkDate);
    reply.send(result);
  });
  app.post<{
    Body: { routes: { from: string; to: string }[]; date?: string };
  }>("/check/batch", {
    schema: {
      body: {
        type:     "object",
        required: ["routes"],
        properties: {
          routes: { type: "array", items: { type: "object" }, maxItems: 20 },
          date:   { type: "string" },
        },
      },
    },
  }, async (req, reply) => {
    const { routes, date } = req.body;
    const checkDate = date ?? new Date().toISOString().slice(0, 10);
    const results = await Promise.all(
      routes.map(r => checkServiceability(r.from, r.to, checkDate))
    );
    const serviceable = results.filter(r => r.serviceable).length;
    reply.send({
      summary: {
        total: results.length,
        serviceable,
        not_serviceable: results.length - serviceable,
      },
      date:    checkDate,
      results: routes.map((r, i) => ({ from: r.from, to: r.to, result: results[i] })),
    });
  });

  app.post<{
    Body: { uap_lane_id: string; date?: string; reason_code: string; notes?: string };
  }>("/suspensions", async (req, reply) => {
    const { uap_lane_id, date, reason_code, notes } = req.body;
    const suspDate = date ?? new Date().toISOString().slice(0, 10);

    const lane = await query(
      "SELECT 1 FROM uap_lane WHERE uap_lane_id = $1", [uap_lane_id]
    );
    if ((lane.rowCount ?? 0) === 0) {
      return reply.code(404).send({ error: "UAP lane not found", uap_lane_id });
    }

    const existing = await query<{ suspension_id: string }>(
      `SELECT suspension_id FROM uap_lane_suspension
       WHERE uap_lane_id = $1 AND suspension_date = $2 AND lifted_at IS NULL`,
      [uap_lane_id, suspDate]
    );
    if (existing.rows.length > 0) {
      return reply.send({
        already_suspended: true,
        suspension_id: existing.rows[0]?.suspension_id,
      });
    }

    const id = `SUS-${uap_lane_id}-${suspDate}-${randomUUID().slice(0, 8)}`;
    await query(
      `INSERT INTO uap_lane_suspension
         (suspension_id, uap_lane_id, suspension_date, reason_code, notes)
       VALUES ($1,$2,$3,$4,$5)`,
      [id, uap_lane_id, suspDate, reason_code, notes ?? null]
    );
    reply.send({
      suspended: true,
      suspension_id: id,
      message: `${uap_lane_id} suspended on ${suspDate} — ${reason_code}`,
    });
  });

  app.delete<{
    Params: { uap_lane_id: string; date: string };
  }>("/suspensions/:uap_lane_id/:date", async (req, reply) => {
    const { uap_lane_id, date } = req.params;
    const result = await query(
      `UPDATE uap_lane_suspension SET lifted_at = NOW()
       WHERE uap_lane_id = $1 AND suspension_date = $2 AND lifted_at IS NULL`,
      [uap_lane_id, date]
    );
    reply.send({
      lifted:  (result.rowCount ?? 0) > 0,
      message: (result.rowCount ?? 0) > 0 ? "Suspension lifted" : "No active suspension found",
    });
  });

  app.get<{ Querystring: { date?: string } }>("/suspensions", async (req, reply) => {
    const date = req.query.date ?? new Date().toISOString().slice(0, 10);
    const rows = await query(
      `SELECT s.*, u.name AS uap_name, l.origin_district, l.destination_district
       FROM   uap_lane_suspension s
       JOIN   uap_lane ul ON ul.uap_lane_id = s.uap_lane_id
       JOIN   uap u       ON u.uap_id       = ul.uap_id
       JOIN   lane l      ON l.lane_id      = ul.lane_id
       WHERE  s.suspension_date = $1 AND s.lifted_at IS NULL`,
      [date]
    );
    reply.send({ date, count: rows.rowCount, suspensions: rows.rows });
  });

  app.get("/network", async (_req, reply) => {
    const [lanes, apps, dps] = await Promise.all([
      query(`
        SELECT l.lane_id, l.origin_district, l.destination_district,
               u.name, u.type, ul.daily_capacity, ul.status,
               COUNT(ds.schedule_id) AS weekly_dispatches
        FROM   lane l
        JOIN   uap_lane ul       ON ul.lane_id  = l.lane_id
        JOIN   uap u             ON u.uap_id    = ul.uap_id
        LEFT JOIN dispatch_schedule ds ON ds.uap_lane_id = ul.uap_lane_id
        GROUP BY l.lane_id, ul.uap_lane_id, u.name, u.type, ul.daily_capacity, ul.status
        ORDER BY l.origin_district
      `),
      query(`
        SELECT ap.app_id,
               COUNT(DISTINCT ap.pincode) AS pickup_pincodes,
               COUNT(DISTINCT ad.pincode) AS delivery_pincodes
        FROM   app_pickup_pincode ap
        LEFT JOIN app_delivery_pincode ad ON ad.app_id = ap.app_id
        GROUP BY ap.app_id
      `),
      query(`SELECT dp_id, COUNT(pincode) AS pincodes FROM dp_pincode GROUP BY dp_id`),
    ]);
    reply.send({
      lanes:        { count: lanes.rowCount, data: lanes.rows },
      app_partners: { count: apps.rowCount,  data: apps.rows },
      dp_partners:  { count: dps.rowCount,   data: dps.rows },
    });
  });

  app.get<{ Params: { pincode: string } }>("/pincode/:pincode", async (req, reply) => {
    const { pincode } = req.params;
    const row = await query("SELECT * FROM pincode WHERE pincode = $1", [pincode]);
    if ((row.rowCount ?? 0) === 0) {
      return reply.code(404).send({ error: "Pincode not found", pincode });
    }
    const [metro, pickup, delivery, dps] = await Promise.all([
      query("SELECT 1 FROM metro_district WHERE district_id = $1", [row.rows[0]?.district_id]),
      query("SELECT app_id FROM app_pickup_pincode WHERE pincode = $1", [pincode]),
      query("SELECT app_id FROM app_delivery_pincode WHERE pincode = $1", [pincode]),
      query("SELECT dp_id FROM dp_pincode WHERE pincode = $1", [pincode]),
    ]);
    reply.send({
      ...row.rows[0],
      is_metro:              (metro.rowCount ?? 0) > 0,
      pickup_apps:           pickup.rows.map(r => r.app_id),
      delivery_apps:         delivery.rows.map(r => r.app_id),
      delivery_dps:          dps.rows.map(r => r.dp_id),
      serviceable_pickup:    (pickup.rowCount ?? 0) > 0,
      serviceable_delivery:  (delivery.rowCount ?? 0) > 0 || (dps.rowCount ?? 0) > 0,
    });
  });

  app.get("/demo", async (_req, reply) => {
    const today = new Date().toISOString().slice(0, 10);
    reply.send({
      service:     "ONDL Coverage Service",
      implements:  ["D3 — Coverage DB schema", "D4 — Three-leg serviceability check"],
      today,
      try_these: {
        "PASS — HYD to VJA":         `/check?from=500001&to=520001`,
        "PASS — HYD to BLR (rail)":  `/check?from=500001&to=560001`,
        "PASS — MUM to PNE":         `/check?from=400001&to=411001`,
        "PASS — DEL to MUM (rail)":  `/check?from=110001&to=400001`,
        "FAIL NO_PICKUP — Kurnool":  `/check?from=518001&to=520001`,
        "FAIL NO_DELIVERY — Tirupati": `/check?from=500001&to=517501`,
        "FAIL NO_LANE — HYD to CHN": `/check?from=500001&to=600001`,
        "Network overview":          "/network",
        "Pincode lookup HYD":        "/pincode/500001",
        "Active suspensions":        `/suspensions?date=${today}`,
      },
    });
  });
}
