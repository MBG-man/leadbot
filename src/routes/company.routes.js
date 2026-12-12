import { Router } from "express";
import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/async-handler.js";
import { generateApiKey } from "../utils/api-key.js";
import { companySchema } from "../validation/schemas.js";

const router = Router();

// Public signup endpoint. A high-entropy API key is generated for the company.
// The raw key is returned once and is never stored in the database.
router.post("/", asyncHandler(async (req, res) => {
  const input = companySchema.parse(req.body);
  const { key, hash, prefix } = generateApiKey();

  const result = await pool.query(
    `INSERT INTO companies (name, email, phone, api_key_hash, api_key_prefix)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name, email, phone, created_at, api_key_prefix`,
    [
      input.name,
      input.email || null,
      input.phone || null,
      hash,
      prefix
    ]
  );

  return res.status(201).json({
    success: true,
    message: "Company registered. Save the API key securely; it will not be shown again.",
    company: result.rows[0],
    api_key: key
  });
}));

export default router;
