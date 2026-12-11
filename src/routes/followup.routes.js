
import express from "express";
import { pool } from "../config/db.js";

const router = express.Router();

// POST /api/follow-ups
router.post("/", async (req, res) => {
  try {
    const {
      company_id,
      lead_id,
      due_at,
      notes
    } = req.body;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    // Validate company ID
    if (!company_id || !uuidRegex.test(company_id)) {
      return res.status(400).json({
        success: false,
        message: "A valid company ID is required"
      });
    }

    // Validate lead ID
    if (!lead_id || !uuidRegex.test(lead_id)) {
      return res.status(400).json({
        success: false,
        message: "A valid lead ID is required"
      });
    }

    // Validate due date
    if (!due_at || typeof due_at !== "string" ||
        Number.isNaN(Date.parse(due_at))) {
      return res.status(400).json({
        success: false,
        message: "A valid follow-up date is required"
      });
    }

    // Validate notes
    if (
      notes !== undefined &&
      notes !== null &&
      typeof notes !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Notes must be text"
      });
    }

    if (notes && notes.length > 2000) {
      return res.status(400).json({
        success: false,
        message: "Notes are too long"
      });
    }

    // Create follow-up
    const result = await pool.query(
      `INSERT INTO follow_ups (
        company_id,
        lead_id,
        due_at,
        notes
      )
      VALUES ($1, $2, $3, $4)
      RETURNING *`,
      [
        company_id,
        lead_id,
        new Date(due_at).toISOString(),
        notes?.trim() || null
      ]
    );

    return res.status(201).json({
      success: true,
      message: "Follow-up scheduled successfully",
      follow_up: result.rows[0]
    });

  } catch (error) {
    console.error("Follow-up creation error:", error.message);

    if (error.code === "23503") {
      return res.status(404).json({
        success: false,
        message: "Company or lead not found for this company"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to schedule follow-up"
    });
  }
});

export default router;
