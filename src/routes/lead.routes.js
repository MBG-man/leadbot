import { Router } from "express";
import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/async-handler.js";
import { leadSchema, leadStatusSchema, uuidSchema } from "../validation/schemas.js";
import { buildLeadCreatedEvent, enqueueLeadCreatedEvent } from "../utils/lead-event.js";

const router = Router();

router.get("/", asyncHandler(async (req, res) => {
  const result = await pool.query(
    `SELECT
       l.id, l.company_id, l.customer_id,
       c.name AS customer_name,
       c.email AS customer_email,
       c.phone AS customer_phone,
       l.source, l.service_type, l.description,
       l.urgency, l.status, l.created_at, l.updated_at
     FROM leads l
     JOIN customers c
       ON c.id = l.customer_id AND c.company_id = l.company_id
     WHERE l.company_id = $1
     ORDER BY l.created_at DESC
     LIMIT 500`,
    [req.companyId]
  );

  return res.status(200).json({
    success: true,
    count: result.rowCount,
    leads: result.rows
  });
}));

router.get("/:id", asyncHandler(async (req, res) => {
  const leadId = uuidSchema.parse(req.params.id);

  const result = await pool.query(
    `SELECT
       l.*,
       c.name AS customer_name,
       c.email AS customer_email,
       c.phone AS customer_phone
     FROM leads l
     JOIN customers c
       ON c.id = l.customer_id AND c.company_id = l.company_id
     WHERE l.id = $1 AND l.company_id = $2`,
    [leadId, req.companyId]
  );

  if (result.rowCount === 0) {
    return res.status(404).json({ success: false, message: "Lead not found" });
  }

  return res.status(200).json({ success: true, lead: result.rows[0] });
}));

router.post("/", asyncHandler(async (req, res) => {
  const input = leadSchema.parse(req.body);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const companyResult = await client.query("SELECT id, name, email FROM companies WHERE id = $1", [req.companyId]);
    const customerResult = await client.query(
      `SELECT id, name, email, phone FROM customers WHERE id = $1 AND company_id = $2`,
      [input.customer_id, req.companyId]
    );
    if (!companyResult.rowCount || !customerResult.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "The referenced record was not found for this company" });
    }
    const result = await client.query(
    `INSERT INTO leads (
       company_id, customer_id, source, service_type, description, urgency
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      req.companyId,
      input.customer_id,
      input.source,
      input.service_type || null,
      input.description || null,
      input.urgency
    ]);
    await enqueueLeadCreatedEvent(client, buildLeadCreatedEvent({ company: companyResult.rows[0], customer: customerResult.rows[0], lead: result.rows[0] }));
    await client.query("COMMIT");

    return res.status(201).json({
    success: true,
    message: "Lead created successfully",
    lead: result.rows[0]
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}));

router.patch("/:id/status", asyncHandler(async (req, res) => {
  const leadId = uuidSchema.parse(req.params.id);
  const input = leadStatusSchema.parse(req.body);

  const result = await pool.query(
    `UPDATE leads
     SET status = $1, updated_at = NOW()
     WHERE id = $2 AND company_id = $3
     RETURNING *`,
    [input.status, leadId, req.companyId]
  );

  if (result.rowCount === 0) {
    return res.status(404).json({ success: false, message: "Lead not found" });
  }

  return res.status(200).json({
    success: true,
    message: "Lead status updated successfully",
    lead: result.rows[0]
  });
}));

export default router;
