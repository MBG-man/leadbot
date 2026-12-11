
import express from "express";
import cors from "cors";
import { pool } from "./config/db.js";
import companyRoutes from "./routes/company.routes.js";
import customerRoutes from "./routes/customer.routes.js";
import leadRoutes from "./routes/lead.routes.js";
import followupRoutes from "./routes/followup.routes.js";



const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use("/api/companies", companyRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/leads", leadRoutes);
app.use("/api/follow-ups", followupRoutes);

 
// Welcome route
app.get("/", (req, res) => {
  res.json({
    message: "HVAC Lead Recovery API",
    status: "running"
  });
});

// Health check
app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: " API is healthy",
    timestamp: new Date().toISOString()
  });
});
app.get("/api/health/db", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");

    res.status(200).json({
      success: true,
      message: "Database connected successfully",
      databaseTime: result.rows[0].now
    });
  } catch (error) {
    console.error("Database connection error:", error.message);

    res.status(500).json({
      success: false,
      message: "Database connection failed"
    });
  }
});

export default app;
