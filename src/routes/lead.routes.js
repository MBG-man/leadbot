
import express from "express";
import { pool } from "../config/db.js";

const router = express.Router();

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
