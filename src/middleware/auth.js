import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/async-handler.js";
import { hashApiKey, isApiKeyFormatValid } from "../utils/api-key.js";

export const requireCompanyApiKey = asyncHandler(async (req, res, next) => {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const apiKey = match?.[1];

  if (!isApiKeyFormatValid(apiKey)) {
    return res.status(401).json({
      success: false,
      message: "A valid company API key is required"
    });
  }

  const keyHash = hashApiKey(apiKey);

  const result = await pool.query(
    `SELECT id
     FROM companies
     WHERE api_key_hash = $1
     LIMIT 1`,
    [keyHash]
  );

  if (result.rowCount === 0) {
    return res.status(401).json({
      success: false,
      message: "Invalid company API key"
    });
  }

  // The tenant/company identity comes from the verified key, never from
  // an untrusted company_id supplied by the caller.
  req.companyId = result.rows[0].id;
  next();
});
