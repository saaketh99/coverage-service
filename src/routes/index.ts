import { FastifyInstance }        from "fastify";
import { checkServiceability }    from "../serviceability/check.js";
import {
  getPincode,
  createSuspension,
  liftSuspension,
  getActiveSuspensions,
  getNetworkOverview,
  getActiveSuspensions as querySuspensions,
} from "../db/queries.js";
import { checkDbHealth }          from "../db/client.js";
import { config }                 from "../config.js";

const START_TIME = Date.now();

export async function routes(app: FastifyInstance): Promise<void> {

  app.get("/health", async (_req, reply) => {
    const dbOk = await checkDbHealth();
    reply.code(dbOk ? 200 : 503).send({
      service:  config.service.name,
      version:  config.service.version,
      status:   dbOk ? "UP" : "DEGRADED",
      db:       dbOk ? "UP" : "DOWN",
      uptime_s: Math.floor((Date.now() - START_TIME) / 1000),
      decisions: ["D3 — Coverage DB schema", "D4 — Three-leg serviceability check"],
    });
  });

  app.get<{
    Querystring: { from?: string; to?: string; date?: string };
  }>("/check", async (req, reply) => {
    const { from, to, date } = req.query;

    if (!from || !to) {
      return reply.code(400).send({
        error:   "MISSING_PARAMS",
        message: "Required: ?from=PINCODE&to=PINCODE",
        example: "/check?from=500001&to=520001",
      });
    }

    const checkDate = date ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkDate)) {
      return reply.code(400).send({
        error:   "INVALID_DATE",
        message: "Date must be YYYY-MM-DD",
      });
    }

    const result = await checkServiceability(from.trim(), to.trim(), checkDate);
    return reply.send(result);
  });

  app.post<{
    Body: { routes: { from: string; to: string }[]; date?: string };
  }>("/check/batch", async (req, reply) => {
    const { routes, date } = req.body;

    if (!Array.isArray(routes) || routes.length === 0) {
      return reply.code(400).send({
        error:   "INVALID_BODY",
        message: "Body must have: { routes: [{from, to}], date? }",
      });
    }
    if (routes.length > 20) {
      return reply.code(400).send({ error: "TOO_MANY", message: "Max 20 routes" });
    }

    const checkDate = date ?? new Date().toISOString().slice(0, 10);

    const results = await Promise.all(
      routes.map(async r => ({
        from:   r.from,
        to:     r.to,
        result: await checkServiceability(r.from, r.to, checkDate),
      }))
    );

    const serviceable     = results.filter(r => r.result.serviceable);
    const not_serviceable = results.filter(r => !r.result.serviceable);

    return reply.send({
      summary: {
        total:             results.length,
        serviceable:       serviceable.length,
        not_serviceable:   not_serviceable.length,
        rejection_reasons: [
          ...new Set(not_serviceable.map(r =>
            !r.result.serviceable ? r.result.reason : ""
          )),
        ].filter(Boolean),
      },
      date: checkDate,
      results,
    });
  });

  app.get<{
    Querystring: { date?: string };
  }>("/suspensions", async (req, reply) => {
    const date = req.query.date ?? new Date().toISOString().slice(0, 10);
    const suspensions = await querySuspensions(date);
    return reply.send({ date, count: suspensions.length, suspensions });
  });

  app.post<{
    Body: {
      uap_lane_id:  string;
      date?:        string;
      reason_code:  string;
      notes?:       string;
    };
  }>("/suspensions", async (req, reply) => {
    const { uap_lane_id, reason_code, notes } = req.body;
    const date = req.body.date ?? new Date().toISOString().slice(0, 10);

    const validReasons = [
      "BUS_BROKEN", "DRIVER_UNAVAILABLE", "WEATHER",
      "STRIKE", "ROUTE_BLOCKED", "OTHER",
    ];

    if (!uap_lane_id || !reason_code) {
      return reply.code(400).send({
        error:         "MISSING_FIELDS",
        required:      ["uap_lane_id", "reason_code"],
        valid_reasons: validReasons,
      });
    }

    if (!validReasons.includes(reason_code)) {
      return reply.code(400).send({
        error:         "INVALID_REASON",
        valid_reasons: validReasons,
      });
    }

    const result = await createSuspension({ uapLaneId: uap_lane_id, date, reasonCode: reason_code, ...(notes !== undefined && { notes }) });
    return reply.send({
      ...result,
      message: result.already_suspended
        ? "Lane already suspended for this date"
        : `Lane ${uap_lane_id} suspended on ${date} — reason: ${reason_code}`,
    });
  });

  app.delete<{
    Params: { uap_lane_id: string; date: string };
  }>("/suspensions/:uap_lane_id/:date", async (req, reply) => {
    const { uap_lane_id, date } = req.params;
    const lifted = await liftSuspension(uap_lane_id, date);
    return reply.send({
      lifted,
      message: lifted
        ? `Suspension lifted for ${uap_lane_id} on ${date}`
        : "No active suspension found",
    });
  });

  app.get("/network", async (_req, reply) => {
    const data = await getNetworkOverview();
    return reply.send({
      lanes:        { count: data.lanes.length,        data: data.lanes },
      app_partners: { count: data.app_partners.length, data: data.app_partners },
      dp_partners:  { count: data.dp_partners.length,  data: data.dp_partners },
    });
  });

  app.get<{
    Params: { pincode: string };
  }>("/pincode/:pincode", async (req, reply) => {
    const pin = await getPincode(req.params["pincode"]);
    if (!pin) {
      return reply.code(404).send({
        error:   "NOT_FOUND",
        pincode: req.params["pincode"],
      });
    }
    return reply.send(pin);
  });

  app.get("/demo", async (_req, reply) => {
    const today = new Date().toISOString().slice(0, 10);
    return reply.send({
      service:     "ONDL Coverage Service",
      description: "D3 schema + D4 three-leg serviceability check",
      today,
      test_routes: {
        "PASS — Hyderabad to Vijayawada": `/check?from=500001&to=520001`,
        "PASS — Hyderabad to Bangalore":  `/check?from=500001&to=560001`,
        "PASS — Mumbai to Pune":          `/check?from=400001&to=411001`,
        "FAIL — NO_PICKUP (no APP at origin)":    `/check?from=518001&to=520001`,
        "FAIL — NO_DELIVERY (no DP at dest)":     `/check?from=500001&to=517501`,
        "FAIL — NO_LANE (no route on this day)":  `/check?from=500001&to=600001`,
      },
      suspension_demo: {
        step_1_suspend: `POST /suspensions  body: { uap_lane_id: "UL001", reason_code: "BUS_BROKEN" }`,
        step_2_check:   `/check?from=500001&to=520001  → now returns LANE_SUSPENDED`,
        step_3_lift:    `DELETE /suspensions/UL001/${today}`,
        step_4_check:   `/check?from=500001&to=520001  → serviceable again`,
      },
    });
  });
}
