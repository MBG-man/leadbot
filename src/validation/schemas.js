import { z } from "zod";

export const uuidSchema = z.string().uuid();

const optionalEmail = z.union([
  z.string().trim().email().max(255),
  z.literal(""),
  z.null()
]).optional();

const optionalPhone = z.union([
  z.string().trim().min(1).max(30),
  z.literal(""),
  z.null()
]).optional();

export const companySchema = z.object({
  name: z.string().trim().min(1).max(150),
  email: optionalEmail,
  phone: optionalPhone
}).strict();

export const customerSchema = z.object({
  company_id: uuidSchema.optional(),
  name: z.string().trim().min(1).max(150),
  email: optionalEmail,
  phone: optionalPhone
}).strict().refine(
  (value) => Boolean(value.email) || Boolean(value.phone),
  { message: "Provide at least an email address or phone number" }
);

export const leadSchema = z.object({
  company_id: uuidSchema.optional(),
  customer_id: uuidSchema,
  source: z.string().trim().min(1).max(50).default("website"),
  service_type: z.string().trim().max(100).nullable().optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  urgency: z.enum(["unknown", "standard", "urgent"]).default("unknown")
}).strict();

export const leadStatusSchema = z.object({
  company_id: uuidSchema.optional(),
  status: z.enum(["new", "contacted", "qualified", "booked", "closed_won", "closed_lost"])
}).strict();

export const followUpSchema = z.object({
  company_id: uuidSchema.optional(),
  lead_id: uuidSchema,
  due_at: z.string().datetime({ offset: true }),
  notes: z.string().trim().max(2000).nullable().optional()
}).strict();

export const followUpStatusSchema = z.object({
  company_id: uuidSchema.optional(),
  status: z.enum(["pending", "completed", "cancelled"])
}).strict();

export const publicLeadSchema = z.object({
  intake_token: z.string().min(1).max(80),
  customer_name: z.string().trim().min(1).max(150),
  customer_email: z.string().trim().email().max(255).optional().or(z.literal("")),
  customer_phone: z.string().trim().max(30).refine((value) => value === "" || /\d/.test(value), "Phone number must contain a digit").optional(),
  service_type: z.string().trim().max(100).optional().or(z.literal("")),
  description: z.string().trim().max(5000).optional().or(z.literal("")),
  urgency: z.enum(["unknown", "standard", "urgent"]).default("unknown"),
  source: z.string().trim().min(1).max(50).default("website"),
  metadata: z.record(z.string().max(100), z.union([
    z.string().max(1000),
    z.number().finite(),
    z.boolean(),
    z.null()
  ])).optional(),
  // Add this as an empty hidden field to website forms. Bots often populate it.
  website: z.string().max(200).optional().default("")
}).strict().refine(
  (value) => Boolean(value.customer_email) || Boolean(value.customer_phone),
  { message: "Provide at least an email address or phone number" }
);
