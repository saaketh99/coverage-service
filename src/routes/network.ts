import { FastifyInstance } from "fastify";
import { query }           from "../db/client.js";

export async function networkRoutes(app: FastifyInstance): Promise<void> {

  app.get("/network", async (_req, reply) => {
    const lanes = await query(`
      SELECT l.lane_id, l.origin_district, l.destination_district,
             u.name AS uap_name, u.type AS uap_type,
             ul.daily_capacity, ul.status,
             COUNT(ds.schedule_id) AS weekly_dispatches
      FROM   lane l
      JOIN   uap_lane ul ON ul.lane_id = l.lane_id
      JOIN   uap u       ON u.uap_id   = ul.uap_id
      LEFT JOIN dispatch_schedule ds ON ds.uap_lane_id = ul.uap_lane_id
      GROUP BY l.lane_id, ul.uap_lane_id, u.name, u.type
      ORDER BY l.origin_district, l.destination_district
    `);

    const apps = await query(`
      SELECT ap.app_id,
             COUNT(DISTINCT ap.pincode) AS pickup_pincodes,
             COUNT(DISTINCT ad.pincode) AS delivery_pincodes
      FROM   app_pickup_pincode ap
      LEFT JOIN app_delivery_pincode ad ON ad.app_id = ap.app_id
      GROUP BY ap.app_id ORDER BY ap.app_id
    `);

    const dps = await query(`
      SELECT dp_id, COUNT(pincode) AS pincodes_covered
      FROM dp_pincode GROUP BY dp_id ORDER BY dp_id
    `);

    return reply.send({
      lanes:        { count: lanes.rows.length,  data: lanes.rows  },
      app_partners: { count: apps.rows.length,   data: apps.rows   },
      dp_partners:  { count: dps.rows.length,    data: dps.rows    },
    });
  });

  app.get<{ Params: { pin: string } }>("/pincode/:pin", async (req, reply) => {
    const { pin } = req.params;

    const row = await query<{
      pincode: string; district_id: string; city: string; state: string;
    }>("SELECT * FROM pincode WHERE pincode=$1", [pin]);

    if (row.rows.length === 0) {
      return reply.status(404).send({ error: "NOT_FOUND", pincode: pin });
    }

    const p = row.rows[0]!;

    const isMetro = await query(
      "SELECT 1 FROM metro_district WHERE district_id=$1", [p.district_id]
    );
    const pickup   = await query("SELECT app_id FROM app_pickup_pincode WHERE pincode=$1", [pin]);
    const delivery = await query("SELECT app_id FROM app_delivery_pincode WHERE pincode=$1", [pin]);
    const dps      = await query("SELECT dp_id FROM dp_pincode WHERE pincode=$1", [pin]);

    return reply.send({
      ...p,
      is_metro:               isMetro.rows.length > 0,
      pickup_apps:            pickup.rows.map(r => (r as { app_id: string }).app_id),
      delivery_apps:          delivery.rows.map(r => (r as { app_id: string }).app_id),
      delivery_dps:           dps.rows.map(r => (r as { dp_id: string }).dp_id),
      serviceable_for_pickup:   pickup.rows.length > 0,
      serviceable_for_delivery: delivery.rows.length > 0 || dps.rows.length > 0,
    });
  });

  app.get("/demo", async (_req, reply) => {
    const today = new Date().toISOString().slice(0, 10);
    return reply.send({
      service:     "ondl-coverage-service",
      version:     "1.0.0",
      description: "D3 (schema) + D4 (three-leg serviceability check)",
      today,
      test_these: {
        "PASS — HYD to VJA":         `/check?from=500001&to=520001&date=${today}`,
        "PASS — HYD to BLR":         `/check?from=500001&to=560001&date=${today}`,
        "PASS — MUM to PNE":         `/check?from=400001&to=411001&date=${today}`,
        "FAIL NO_PICKUP — Kurnool":  `/check?from=518001&to=520001&date=${today}`,
        "FAIL NO_DELIVERY — TPT":    `/check?from=500001&to=517501&date=${today}`,
        "FAIL NO_LANE — HYD to CHN": `/check?from=500001&to=600001&date=${today}`,
      },
      suspension_demo: {
        step_1_suspend: `POST /suspensions  { uap_lane_id: "UL001", reason_code: "BUS_BROKEN" }`,
        step_2_check:   `/check?from=500001&to=520001  ← now returns LANE_SUSPENDED`,
        step_3_lift:    `DELETE /suspensions/UL001/${today}`,
        step_4_check:   `/check?from=500001&to=520001  ← serviceable again`,
      },
      other: {
        network:   "/network",
        pincode:   "/pincode/500001",
        suspended: `/suspensions?date=${today}`,
        batch:     "POST /check/batch  { routes: [{from, to}] }",
      },
    });
  });
}
