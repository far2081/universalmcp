import crypto from 'node:crypto';
import { HttpError } from './http.mjs';

/**
 * Archetype-specific operational workflows and validated state machines.
 * Every workflow record is scoped by tenant_id in workflow_records.
 */
export const WORKFLOW_DEFINITIONS = Object.freeze({
  ecommerce: {
    fulfillment: {
      label: 'Order Fulfillment',
      initial: 'awaiting_pick',
      transitions: {
        awaiting_pick: ['packed', 'cancelled'],
        packed: ['dispatched', 'cancelled'],
        dispatched: ['delivered', 'returned'],
        delivered: ['returned'],
        returned: [],
        cancelled: [],
      },
    },
    return_request: {
      label: 'Return & Refund',
      initial: 'requested',
      transitions: {
        requested: ['approved', 'rejected'],
        approved: ['received', 'rejected'],
        received: ['refunded'],
        refunded: [],
        rejected: [],
      },
    },
  },
  school: {
    admission: {
      label: 'Student Admission',
      initial: 'submitted',
      transitions: {
        submitted: ['review', 'declined'],
        review: ['interview', 'waitlisted', 'accepted', 'declined'],
        interview: ['accepted', 'waitlisted', 'declined'],
        waitlisted: ['accepted', 'declined'],
        accepted: ['enrolled', 'declined'],
        enrolled: [],
        declined: [],
      },
    },
    attendance_record: {
      label: 'Cohort Attendance',
      initial: 'scheduled',
      transitions: {
        scheduled: ['recorded'],
        recorded: ['verified'],
        verified: [],
      },
    },
  },
  hospital: {
    appointment: {
      label: 'Patient Appointment',
      initial: 'requested',
      transitions: {
        requested: ['confirmed', 'cancelled'],
        confirmed: ['checked_in', 'cancelled', 'no_show'],
        checked_in: ['in_consultation', 'cancelled'],
        in_consultation: ['completed'],
        completed: [],
        cancelled: [],
        no_show: [],
      },
    },
    intake_triage: {
      label: 'Clinical Intake & Triage',
      initial: 'pending',
      transitions: {
        pending: ['triaged'],
        triaged: ['assigned'],
        assigned: ['cleared'],
        cleared: [],
      },
    },
  },
  restaurant: {
    table_reservation: {
      label: 'Table Reservation',
      initial: 'requested',
      transitions: {
        requested: ['confirmed', 'cancelled'],
        confirmed: ['seated', 'cancelled', 'no_show'],
        seated: ['completed'],
        completed: [],
        cancelled: [],
        no_show: [],
      },
    },
    kitchen_ticket: {
      label: 'Kitchen Ticket',
      initial: 'queued',
      transitions: {
        queued: ['preparing', 'voided'],
        preparing: ['plated', 'voided'],
        plated: ['served'],
        served: [],
        voided: [],
      },
    },
  },
  crm: {
    deal_pipeline: {
      label: 'Deal Pipeline',
      initial: 'lead',
      transitions: {
        lead: ['qualified', 'lost'],
        qualified: ['proposal', 'lost'],
        proposal: ['negotiation', 'lost'],
        negotiation: ['won', 'lost'],
        won: [],
        lost: [],
      },
    },
    follow_up: {
      label: 'Account Follow-up',
      initial: 'scheduled',
      transitions: {
        scheduled: ['completed', 'rescheduled'],
        rescheduled: ['completed'],
        completed: [],
      },
    },
  },
  erp: {
    purchase_order: {
      label: 'Purchase Order',
      initial: 'draft',
      transitions: {
        draft: ['submitted', 'cancelled'],
        submitted: ['approved', 'cancelled'],
        approved: ['ordered', 'cancelled'],
        ordered: ['received'],
        received: ['invoiced'],
        invoiced: [],
        cancelled: [],
      },
    },
    invoice: {
      label: 'Vendor Invoice',
      initial: 'draft',
      transitions: {
        draft: ['issued', 'void'],
        issued: ['paid', 'overdue', 'void'],
        overdue: ['paid', 'void'],
        paid: [],
        void: [],
      },
    },
  },
  inventory: {
    stock_transfer: {
      label: 'Stock Transfer',
      initial: 'requested',
      transitions: {
        requested: ['picked', 'cancelled'],
        picked: ['in_transit', 'cancelled'],
        in_transit: ['received'],
        received: [],
        cancelled: [],
      },
    },
    cycle_count: {
      label: 'Warehouse Cycle Count',
      initial: 'scheduled',
      transitions: {
        scheduled: ['counting'],
        counting: ['reconciled'],
        reconciled: [],
      },
    },
  },
  generic: {
    service_request: {
      label: 'Service Request',
      initial: 'new',
      transitions: {
        new: ['triaged', 'cancelled'],
        triaged: ['in_progress', 'cancelled'],
        in_progress: ['completed', 'cancelled'],
        completed: [],
        cancelled: [],
      },
    },
    task: {
      label: 'Operational Task',
      initial: 'todo',
      transitions: {
        todo: ['doing'],
        doing: ['done'],
        done: [],
      },
    },
  },
});

export function workflowCatalogFor(archetype) {
  return WORKFLOW_DEFINITIONS[archetype] || WORKFLOW_DEFINITIONS.generic;
}

export function getWorkflowSpec(archetype, workflowType) {
  const catalog = workflowCatalogFor(archetype);
  const spec = catalog[workflowType];
  if (!spec) {
    throw new HttpError(400, `Unknown workflow "${workflowType}" for archetype "${archetype}".`);
  }
  return spec;
}

export function canTransition(archetype, workflowType, fromStatus, toStatus) {
  const spec = getWorkflowSpec(archetype, workflowType);
  const allowed = spec.transitions[fromStatus] || [];
  return allowed.includes(toStatus);
}

function newWorkflowRef(workflowType) {
  const prefix = String(workflowType || 'WF').slice(0, 3).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `WF-${prefix}-${rand}`;
}

export function mapWorkflowRow(row) {
  let payload = {};
  try { payload = JSON.parse(row.payload || '{}'); } catch { payload = {}; }
  return {
    id: row.id,
    tenantId: row.tenant_id,
    archetype: row.archetype,
    workflowType: row.workflow_type,
    reference: row.reference,
    title: row.title,
    status: row.status,
    assignedTo: row.assigned_to,
    actorEmail: row.actor_email,
    payload,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createWorkflowRecord(db, { tenantId, archetype, workflowType, title, assignedTo = '', actorEmail = '', payload = {}, createdBy = null }) {
  const spec = getWorkflowSpec(archetype, workflowType);
  const reference = newWorkflowRef(workflowType);
  const now = new Date().toISOString();
  const inserted = db.prepare(`
    INSERT INTO workflow_records (tenant_id, archetype, workflow_type, reference, title, status, assigned_to, actor_email, payload, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(tenantId) || 1,
    archetype,
    workflowType,
    reference,
    String(title || spec.label).slice(0, 140),
    spec.initial,
    String(assignedTo || '').slice(0, 120),
    String(actorEmail || '').slice(0, 120),
    JSON.stringify(payload && typeof payload === 'object' ? payload : {}),
    createdBy,
    now,
    now,
  );
  const row = db.prepare('SELECT * FROM workflow_records WHERE id = ? AND tenant_id = ?').get(Number(inserted.lastInsertRowid), Number(tenantId) || 1);
  return mapWorkflowRow(row);
}

export function transitionWorkflowRecord(db, { tenantId, archetype, reference, nextStatus, assignedTo }) {
  const tid = Number(tenantId) || 1;
  const row = db.prepare('SELECT * FROM workflow_records WHERE reference = ? AND tenant_id = ?').get(reference, tid);
  if (!row) throw new HttpError(404, 'Workflow record not found.');
  if (!canTransition(row.archetype || archetype, row.workflow_type, row.status, nextStatus)) {
    throw new HttpError(409, `Invalid transition from "${row.status}" to "${nextStatus}" for ${row.workflow_type}.`);
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE workflow_records
    SET status = ?, assigned_to = COALESCE(?, assigned_to), updated_at = ?
    WHERE id = ? AND tenant_id = ?
  `).run(nextStatus, assignedTo !== undefined ? String(assignedTo).slice(0, 120) : null, now, row.id, tid);
  return mapWorkflowRow(db.prepare('SELECT * FROM workflow_records WHERE id = ? AND tenant_id = ?').get(row.id, tid));
}
