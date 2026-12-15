import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";

import { pool } from "./config/db.js";
import { env, allowedOrigins } from "./config/env.js";
import { requireCompanyApiKey } from "./middleware/auth.js";
import { rejectMismatchedCompanyId } from "./middleware/tenant.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";

import companyRoutes from "./routes/company.routes.js";
import customerRoutes from "./routes/customer.routes.js";
import leadRoutes from "./routes/lead.routes.js";
import followUpRoutes from "./routes/followup.routes.js";
import publicLeadRoutes from "./routes/public-lead.routes.js";

const app = express();

app.disable("x-powered-by");
// Use only the configured trusted proxy hop count. Keep at 0 unless direct
// access is blocked and trusted proxies overwrite forwarded client headers.
app.set("trust proxy", env.TRUST_PROXY_HOPS);
app.use((req, res, next) => {
  req.id = randomUUID();
  res.setHeader("X-Request-Id", req.id);
  next();
});

app.use(helmet());

const standardCors = cors({
  origin(origin, callback) {
    // Requests without Origin include curl/server-to-server requests.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed by CORS"));
  },
  methods: ["GET", "POST", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600
});

// Public lead intake checks Origin against the business-specific allowlist.
// Reflecting it here enables website form preflight; it does not authorize
// intake by itself. All other API routes keep the global exact-origin allowlist.
app.use((req, res, next) => {
  if (req.path === "/api/public/leads" || req.path.startsWith("/api/public/leads/")) {
    const origin = req.get("origin");
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      return res.sendStatus(204);
    }
    return next();
  }
  return standardCors(req, res, next);
});

app.use(express.json({ limit: "20kb", strict: true }));

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please try again later."
  }
});

const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many company registration attempts. Try again later."
  }
});

const publicLeadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many enquiries. Please try again later." }
});

app.use(generalLimiter);

app.get("/", (req, res) => {
  res.status(200).json({
    name: "HVAC Lead Recovery API",
    status: "running",
    request_id: req.id
  });
});

app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    status: "healthy",
    timestamp: new Date().toISOString()
  });
});

// Do not expose database hostnames, credentials, or raw errors in health output.
app.get("/api/health/db", async (req, res, next) => {
  try {
    await pool.query("SELECT 1");
    return res.status(200).json({
      success: true,
      message: "Database connection is healthy"
    });
  } catch (error) {
    return next(error);
  }
});

// Public company registration is rate-limited. It returns an API key once.
app.use("/api/companies", signupLimiter, companyRoutes);
app.use("/api/public/leads", publicLeadLimiter, publicLeadRoutes);

// All tenant data routes require a valid company API key.
app.use("/api/customers", requireCompanyApiKey, rejectMismatchedCompanyId, customerRoutes);
app.use("/api/leads", requireCompanyApiKey, rejectMismatchedCompanyId, leadRoutes);
app.use("/api/follow-ups", requireCompanyApiKey, rejectMismatchedCompanyId, followUpRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
