
import express from "express";
import { pool } from "../config/db.js";

const router = express.Router();

// POST /api/companies
router.post("/", async (req, res) => {
  try {
    const { name, email, phone } = req.body;

    // Validate required information
    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Company name is required"
      });
    }

    // Validate optional fields
    if (
      (email !== undefined && email !== null && typeof email !== "string") ||
      (phone !== undefined && phone !== null && typeof phone !== "string")
    ) {
      return res.status(400).json({
        success: false,
        message: "Email and phone must be text"
      });
    }

    const companyName = name.trim();
    const companyEmail = email?.trim() || null;
    const companyPhone = phone?.trim() || null;

    if (companyName.length > 150) {
      return res.status(400).json({
        success: false,
        message: "Company name is too long"
      });
    }

    if (
      companyEmail &&
      (companyEmail.length > 255 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(companyEmail))
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address"
      });
    }

    if (companyPhone && companyPhone.length > 30) {
      return res.status(400).json({
        success: false,
        message: "Phone number is too long"
      });
    }

    // Save company in PostgreSQL
    const result = await pool.query(
      `INSERT INTO companies (name, email, phone)
       VALUES ($1, $2, $3)
       RETURNING id, name, email, phone, created_at`,
      [companyName, companyEmail, companyPhone]
    );

    return res.status(201).json({
      success: true,
      message: "Company registered successfully",
      company: result.rows[0]
    });

  } catch (error) {
    console.error("Company registration error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to register company"
    });
  }
});

export default router;
