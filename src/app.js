
import express from "express";
import cors from "cors";

const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: "10kb" }));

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

export default app;
