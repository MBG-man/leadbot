
-- =========================================
-- HVAC LEAD RECOVERY SYSTEM
-- Migration: 001_initial_schema
-- =========================================

-- 1. Companies
CREATE TABLE companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(30),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Customers
CREATE TABLE customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    company_id UUID NOT NULL
        REFERENCES companies(id) ON DELETE CASCADE,

    name VARCHAR(150) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(30),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- At least one contact method is required.
    CONSTRAINT customer_contact_required
        CHECK (email IS NOT NULL OR phone IS NOT NULL),

    -- Supports company-scoped foreign keys.
    CONSTRAINT customers_id_company_unique
        UNIQUE (id, company_id)
);

-- 3. Leads
CREATE TABLE leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    company_id UUID NOT NULL
        REFERENCES companies(id) ON DELETE CASCADE,

    customer_id UUID NOT NULL,

    source VARCHAR(50) NOT NULL DEFAULT 'website',
    service_type VARCHAR(100),
    description TEXT,

    urgency VARCHAR(20) NOT NULL DEFAULT 'unknown'
        CHECK (urgency IN ('unknown', 'standard', 'urgent')),

    status VARCHAR(30) NOT NULL DEFAULT 'new'
        CHECK (
            status IN (
                'new',
                'contacted',
                'qualified',
                'booked',
                'closed_won',
                'closed_lost'
            )
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Ensures a lead cannot reference another
    -- company's customer.
    CONSTRAINT leads_customer_company_fk
        FOREIGN KEY (customer_id, company_id)
        REFERENCES customers(id, company_id),

    CONSTRAINT leads_id_company_unique
        UNIQUE (id, company_id)
);

-- 4. Follow-ups
CREATE TABLE follow_ups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    company_id UUID NOT NULL
        REFERENCES companies(id) ON DELETE CASCADE,

    lead_id UUID NOT NULL,

    due_at TIMESTAMPTZ NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (
            status IN ('pending', 'completed', 'cancelled')
        ),

    notes TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Ensures a follow-up belongs to the same
    -- company as its lead.
    CONSTRAINT followups_lead_company_fk
        FOREIGN KEY (lead_id, company_id)
        REFERENCES leads(id, company_id)
        ON DELETE CASCADE
);

-- =========================================
-- INDEXES
-- =========================================

CREATE INDEX idx_customers_company
    ON customers(company_id);

CREATE INDEX idx_leads_company
    ON leads(company_id);

CREATE INDEX idx_leads_status
    ON leads(company_id, status);

CREATE INDEX idx_followups_due
    ON follow_ups(company_id, status, due_at);
