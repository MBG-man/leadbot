import { Router } from "express";
import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  followUpSchema,
  followUpStatusSchema,
  uuidSchema
} from "../validation/schemas.js";

const router = Router();

router.get("/", asyncHandler(async (req, res) => {
  const status = req.query.status;
  const allowed = ["pending", "completed", "cancelled"];

  if (status !== undefined && !allowed.includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Invalid follow-up status"
    });
  }

  const values = [req.companyId];
  let statusClause = "";

  if (status) {
    values.push(status);
    statusClause = "AND status = $2";
  }

  const result = await pool.query(
    `SELECT id, company_id, lead_id, due_at, status, notes, created_at
     FROM follow_ups
     WHERE company_id = $1 ${statusClause}
     ORDER BY due_at ASC
     LIMIT 500`,
    values
  );

  return res.status(200).json({
    success: true,
    count: result.rowCount,
    follow_ups: result.rows
  });
}));

router.post("/", asyncHandler(async (req, res) => {
  const input = followUpSchema.parse(req.body);

  const result = await pool.query(
    `INSERT INTO follow_ups (company_id, lead_id, due_at, notes)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [req.companyId, input.lead_id, input.due_at, input.notes || null]
  );

  return res.status(201).json({
    success: true,
    message: "Follow-up scheduled successfully",
    follow_up: result.rows[0]
  });
}));

router.patch("/:id/status", asyncHandler(async (req, res) => {
  const followUpId = uuidSchema.parse(req.params.id);
  const input = followUpStatusSchema.parse(req.body);

  const result = await pool.query(
    `UPDATE follow_ups
     SET status = $1
     WHERE id = $2 AND company_id = $3
     RETURNING *`,
    [input.status, followUpId, req.companyId]
  );

  if (result.rowCount === 0) {
    return res.status(404).json({ success: false, message: "Follow-up not found" });
  }

  return res.status(200).json({
    success: true,
    message: "Follow-up status updated successfully",
    follow_up: result.rows[0]
  });
}));

export default router;
