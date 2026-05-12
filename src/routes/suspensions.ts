import { FastifyInstance } from "fastify";
import { query }           from "../db/client.js";
import { randomUUID }      from "crypto";

const VALID_REASONS = [
  "BUS_BROKEN","DRIVER_UNAVAILABLE","WEATHER",
  "STRIKE","ROUTE_BLOCKED","OTHER",
] as const;
type ReasonCode = typeof VALID_REASONS[number];

export async function suspensionRoutes(app: FastifyInstance): Promise<void> {

  app.get<{ Querystring: { date?: string } }>("/suspensions", async (req, reply) => {
    const date = req.query.date ?? new Date().toISOString().slice(0, 10);
    const rows = await query<{
      suspension_id: string; uap_lane_id: string; suspension_date: string;
      reason_code: string; notes: string | null; created_at: string;
      uap_name: string; origin_district: string; destination_district: string;
    }>(`
      SELECT s.suspension_id, s.uap_lane_id, s.suspension_date,
             s.reason_code, s.notes, s.created_at::text,
             u.name AS uap_name,
             l.origin_district, l.destination_district
      FROM   uap_lane_suspension s
      JOIN   uap_lane ul ON ul.uap_lane_id = s.uap_lane_id
      JOIN   uap u       ON u.uap_id       = ul.uap_id
      JOIN   lane l      ON l.lane_id      = ul.lane_id
      WHERE  s.suspension_date = $1 AND s.lifted_at IS NULL
      ORDER BY s.created_at
    `, [date]);

    return reply.send({ date, count: rows.rows.length, suspensions: rows.rows });
  });

  app.post<{
    Body: { uap_lane_id: string; date?: string; reason_code: string; notes?: string };
  }>("/suspensions", async (req, reply) => {
    const { uap_lane_id, reason_code, notes } = req.body;
    const date = req.body.date ?? new Date().toISOString().slice(0, 10);

    if (!uap_lane_id || !reason_code) {
      return reply.status(400).send({
        error:         "MISSING_FIELDS",
        required:      ["uap_lane_id", "reason_code"],
        valid_reasons: VALID_REASONS,
      });
    }

    if (!VALID_REASONS.includes(reason_code as ReasonCode)) {
      return reply.status(400).send({
        error: "INVALID_REASON", valid_reasons: VALID_REASONS,
      });
    }

    const lane = await query(
      "SELECT uap_lane_id FROM uap_lane WHERE uap_lane_id = $1", [uap_lane_id]
    );
    if (lane.rows.length === 0) {
      return reply.status(404).send({ error: "UAP_LANE_NOT_FOUND", uap_lane_id });
    }

    const existing = await query<{ suspension_id: string }>(
      `SELECT suspension_id FROM uap_lane_suspension
       WHERE uap_lane_id=$1 AND suspension_date=$2 AND lifted_at IS NULL`,
      [uap_lane_id, date]
    );
    if (existing.rows.length > 0) {
      return reply.send({
        already_suspended: true,
        suspension_id:     existing.rows[0]!.suspension_id,
        message:           "Lane already suspended for this date",
      });
    }

    const id = randomUUID();
    await query(
      `INSERT INTO uap_lane_suspension(suspension_id,uap_lane_id,suspension_date,reason_code,notes)
       VALUES($1,$2,$3,$4,$5)`,
      [id, uap_lane_id, date, reason_code, notes ?? null]
    );

    return reply.status(201).send({
      suspended:     true,
      suspension_id: id,
      message:       `${uap_lane_id} suspended on ${date} — ${reason_code}`,
    });
  });

  app.delete<{
    Params: { uap_lane_id: string; date: string };
  }>("/suspensions/:uap_lane_id/:date", async (req, reply) => {
    const { uap_lane_id, date } = req.params;

    const result = await query(
      `UPDATE uap_lane_suspension SET lifted_at = NOW()
       WHERE uap_lane_id=$1 AND suspension_date=$2 AND lifted_at IS NULL`,
      [uap_lane_id, date]
    );

    const lifted = (result.rowCount ?? 0) > 0;
    return reply.send({
      lifted,
      message: lifted
        ? `Suspension lifted for ${uap_lane_id} on ${date}`
        : "No active suspension found",
    });
  });
}
