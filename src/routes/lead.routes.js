
import express from "express";
import { pool } from "../config/db.js";

const router = express.Router();

// GET /api/leads?company_id=COMPANY_UUID
router.get("/", async (req, res) => {
  try {
    const { company_id } = req.query;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!company_id || !uuidRegex.test(company_id)) {
      return res.status(400).json({
        success: false,
        message: "A valid company ID is required"
      });
    }

    const result = await pool.query(
      `SELECT
        l.id,
        l.company_id,
        l.customer_id,
        c.name AS customer_name,
        c.email AS customer_email,
        c.phone AS customer_phone,
        l.source,
        l.service_type,
        l.description,
        l.urgency,
        l.status,
        l.created_at,
        l.updated_at
      FROM leads l
      JOIN customers c ON l.customer_id = c.id
      WHERE l.company_id = $1
      ORDER BY l.created_at DESC`,
      [company_id]
    );

    return res.status(200).json({
      success: true,
      count: result.rows.length,
      leads: result.rows
    });

  } catch (error) {
    console.error("Fetch leads error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve leads"
    });
  }
});
// new GET endpoint to fetch a specific lead by its ID

// GET /api/leads/:id?company_id=COMPANY_UUID
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { company_id } = req.query;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid lead ID"
      });
    }

    if (!company_id || !uuidRegex.test(company_id)) {
      return res.status(400).json({
        success: false,
        message: "A valid company ID is required"
      });
    }

    const result = await pool.query(
      `SELECT
        l.*,
        c.name AS customer_name,
        c.email AS customer_email,
        c.phone AS customer_phone
      FROM leads l
      JOIN customers c ON l.customer_id = c.id
      WHERE l.id = $1 AND l.company_id = $2`,
      [id, company_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Lead not found"
      });
    }

    return res.status(200).json({
      success: true,
      lead: result.rows[0]
    });

  } catch (error) {
    console.error("Fetch lead error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve lead"
    });
  }
});

 // PATCH /api/leads/:id/status
router.patch("/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { company_id, status } = req.body;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid lead ID"
      });
    }

    if (!company_id || !uuidRegex.test(company_id)) {
      return res.status(400).json({
        success: false,
        message: "A valid company ID is required"
      });
    }

    const allowedStatuses = [
      "new",
      "contacted",
      "qualified",
      "booked",
      "closed_won",
      "closed_lost"
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid lead status"
      });
    }

    const result = await pool.query(
      `UPDATE leads
       SET status = $1, updated_at = NOW()
       WHERE id = $2 AND company_id = $3
       RETURNING *`,
      [status, id, company_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Lead not found"
      });
    }

    return res.status(200).json({
      success: true,
      message: "Lead status updated successfully",
      lead: result.rows[0]
    });

  } catch (error) {
    console.error("Update lead error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to update lead status"
    });
  }
});


// POST /api/leads
router.post("/", async (req, res) => {
  try {
    const {
      company_id,
      customer_id,
      source,
      service_type,
      description,
      urgency
    } = req.body;

    // Validate company ID
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!company_id || !uuidRegex.test(company_id)) {
      return res.status(400).json({
        success: false,
        message: "A valid company ID is required"
      });
    }

    // Validate customer ID
    if (!customer_id || !uuidRegex.test(customer_id)) {
      return res.status(400).json({
        success: false,
        message: "A valid customer ID is required"
      });
    }

    // Validate optional text fields
    const optionalFields = {
      source,
      service_type,
      description
    };

    for (const [field, value] of Object.entries(optionalFields)) {
      if (value !== undefined && value !== null &&
          typeof value !== "string") {
        return res.status(400).json({
          success: false,
          message: `${field} must be text`
        });
      }
    }

    const leadSource = source?.trim() || "website";
    const serviceType = service_type?.trim() || null;
    const leadDescription = description?.trim() || null;
    const leadUrgency = urgency || "unknown";

    if (leadSource.length > 50) {
      return res.status(400).json({
        success: false,
        message: "Source is too long"
      });
    }

    if (serviceType && serviceType.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Service type is too long"
      });
    }

    if (leadDescription && leadDescription.length > 5000) {
      return res.status(400).json({
        success: false,
        message: "Description is too long"
      });
    }

    // Validate urgency
    const allowedUrgencies = ["unknown", "standard", "urgent"];

    if (!allowedUrgencies.includes(leadUrgency)) {
      return res.status(400).json({
        success: false,
        message: "Invalid urgency value"
      });
    }

    // Create lead
    const result = await pool.query(
      `INSERT INTO leads (
        company_id,
        customer_id,
        source,
        service_type,
        description,
        urgency
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *`,
      [
        company_id,
        customer_id,
        leadSource,
        serviceType,
        leadDescription,
        leadUrgency
      ]
    );

    return res.status(201).json({
      success: true,
      message: "Lead created successfully",
      lead: result.rows[0]
    });

  } catch (error) {
    console.error("Lead creation error:", error.message);

    if (error.code === "23503") {
      return res.status(404).json({
        success: false,
        message: "Company or customer not found for this company"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create lead"
    });
  }
});

export default router;
