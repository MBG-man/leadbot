import { Router } from "express";
import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/async-handler.js";
import { customerSchema } from "../validation/schemas.js";

const router = Router();

router.post("/", asyncHandler(async (req, res) => {
  const input = customerSchema.parse(req.body);

  const result = await pool.query(
    `INSERT INTO customers (company_id, name, email, phone)
     VALUES ($1, $2, $3, $4)
     RETURNING id, company_id, name, email, phone, created_at`,
    [req.companyId, input.name, input.email || null, input.phone || null]
  );

  return res.status(201).json({
    success: true,
    message: "Customer created successfully",
    customer: result.rows[0]
  });
}));

export default router;
