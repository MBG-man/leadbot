import { Router } from "express";
import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/async-handler.js";
import { hashPublicIntakeToken, isPublicIntakeTokenFormatValid } from "../utils/public-intake-token.js";
import { publicLeadSchema } from "../validation/schemas.js";
import { buildLeadCreatedEvent, enqueueLeadCreatedEvent } from "../utils/lead-event.js";

const router = Router();
const invalidIntake = { success: false, message: "This business intake form is unavailable" };

function isValidOrigin(origin) {
  try {
    const parsed = new URL(origin);
    return ["http:", "https:"].includes(parsed.protocol) && parsed.origin === origin;
  } catch {
    return false;
  }
}

router.post("/", asyncHandler(async (req, res) => {
  const input = publicLeadSchema.parse(req.body);

  // This hidden field is a low-cost bot trap. It intentionally returns the
  // same response as a successful submission so bots learn nothing useful.
  if (input.website) {
    return res.status(202).json({ success: true, message: "Enquiry received" });
  }

  const origin = req.get("origin");
  if (!origin || !isValidOrigin(origin) || !isPublicIntakeTokenFormatValid(input.intake_token)) {
    return res.status(404).json(invalidIntake);
  }

  const tokenHash = hashPublicIntakeToken(input.intake_token);
  const client = await pool.connect();
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;

    const companyResult = await client.query(
      `SELECT id, name, email
       FROM companies
       WHERE public_intake_token_hash = $1
         AND $2 = ANY(public_intake_origins)
       LIMIT 1`,
      [tokenHash, origin]
    );

    if (companyResult.rowCount === 0) {
      await client.query("ROLLBACK");
      transactionOpen = false;
      return res.status(404).json(invalidIntake);
    }

    const companyId = companyResult.rows[0].id;
    const normalizedEmail = input.customer_email?.toLowerCase() || null;
    // Match the SQL normalization below so equivalent phone formats share
    // the same advisory lock and cannot race into duplicate customers.
    const normalizedPhone = input.customer_phone?.replace(/[^0-9+]/g, "") || null;

    // Serialize matching contact submissions per tenant, including the case
    // where a matching customer row does not exist yet.
    const lockKeys = [normalizedEmail, normalizedPhone]
      .filter(Boolean)
      .map((contact) => `${companyId}:${contact}`)
      .sort();
    for (const lockKey of lockKeys) {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [lockKey]);
    }

    const customerResult = await client.query(
      `SELECT id, name, email, phone
       FROM customers
       WHERE company_id = $1
         AND (($2::text IS NOT NULL AND lower(email) = $2)
           OR ($3::text IS NOT NULL AND regexp_replace(phone, '[^0-9+]', '', 'g') = $3))
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE`,
      [companyId, normalizedEmail, normalizedPhone]
    );

    let customerId = customerResult.rows[0]?.id;
    if (!customerId) {
      const createdCustomer = await client.query(
        `INSERT INTO customers (company_id, name, email, phone)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [companyId, input.customer_name, normalizedEmail, input.customer_phone || null]
      );
      customerId = createdCustomer.rows[0].id;
    }

    const leadResult = await client.query(
        `INSERT INTO leads (company_id, customer_id, source, service_type, description, urgency, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING id, source, service_type, description, urgency, created_at`,
      [
        companyId,
        customerId,
        input.source,
        input.service_type || null,
        input.description || null,
        input.urgency,
        JSON.stringify(input.metadata ?? {})
      ]
    );

    const eventCustomer = customerResult.rows[0] ?? {
      name: input.customer_name,
      email: normalizedEmail,
      phone: input.customer_phone || null
    };
    const event = buildLeadCreatedEvent({ company: companyResult.rows[0], lead: leadResult.rows[0], customer: eventCustomer });
    await enqueueLeadCreatedEvent(client, event);

    await client.query("COMMIT");
    transactionOpen = false;
    return res.status(201).json({
      success: true,
      message: "Enquiry received",
      lead: { id: leadResult.rows[0].id, created_at: leadResult.rows[0].created_at }
    });
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original error and keep database details out of output.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}));

export default router;
