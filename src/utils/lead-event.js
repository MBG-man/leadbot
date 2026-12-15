import { randomUUID } from "node:crypto";

export function buildLeadCreatedEvent({ company, lead, customer }) {
  return {
    event_id: randomUUID(),
    event_type: "lead.created",
    occurred_at: lead.created_at,
    company: {
      id: company.id,
      name: company.name,
      notification_email: company.email
    },
    lead: {
      id: lead.id,
      customer_name: customer.name,
      customer_email: customer.email,
      customer_phone: customer.phone,
      service_type: lead.service_type,
      description: lead.description,
      urgency: lead.urgency,
      source: lead.source
    }
  };
}

export async function enqueueLeadCreatedEvent(client, event) {
  await client.query(
    `INSERT INTO webhook_event_outbox (event_id, event_type, lead_id, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [event.event_id, event.event_type, event.lead.id, JSON.stringify(event)]
  );
}
