
import express from "express";
import { pool } from "../config/db.js";

const router = express.Router();

// POST /api/customers
router.post("/", async (req, res) => {
  try {
    const { company_id, name, email, phone } = req.body;

    // Validate required fields
    if (
      !company_id ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(company_id)
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid company ID is required"
      });
    }

    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Customer name is required"
      });
    }

    if (
      (email !== undefined && email !== null && typeof email !== "string") ||
      (phone !== undefined && phone !== null && typeof phone !== "string")
    ) {
      return res.status(400).json({
        success: false,
        message: "Email and phone must be text"
      });
    }

    const customerName = name.trim();
    const customerEmail = email?.trim() || null;
    const customerPhone = phone?.trim() || null;

    if (customerName.length > 150) {
      return res.status(400).json({
        success: false,
        message: "Customer name is too long"
      });
    }

    if (!customerEmail && !customerPhone) {
      return res.status(400).json({
        success: false,
        message: "Provide at least an email or phone number"
      });
    }

    if (
      customerEmail &&
      (customerEmail.length > 255 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail))
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address"
      });
    }

    if (customerPhone && customerPhone.length > 30) {
      return res.status(400).json({
        success: false,
        message: "Phone number is too long"
      });
    }

    // Insert customer into PostgreSQL
    const result = await pool.query(
      `INSERT INTO customers (company_id, name, email, phone)
       VALUES ($1, $2, $3, $4)
       RETURNING id, company_id, name, email, phone, created_at`,
      [company_id, customerName, customerEmail, customerPhone]
    );

    return res.status(201).json({
      success: true,
      message: "Customer created successfully",
      customer: result.rows[0]
    });

  } catch (error) {
    console.error("Customer creation error:", error.message);

    if (error.code === "23503") {
      return res.status(404).json({
        success: false,
        message: "Company not found"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create customer"
    });
  }
});

export default router;
