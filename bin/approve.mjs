#!/usr/bin/env node
/**
 * Approve or deny a destructive builder action.
 *
 *   npm run approve -- <id>          approve once
 *   npm run approve -- <id> --deny   deny
 *   npm run approve -- --list        list pending requests
 *
 * Reading the request out-of-band (in the human's terminal) keeps approval in
 * human hands even when an AI agent is driving the MCP tools.
 */
import { parseArgs } from 'node:util';
import { decideApproval, getApproval, listApprovals, SafetyError } from '../src/safety.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    deny: { type: 'boolean', default: false },
    list: { type: 'boolean', default: false },
  },
});

function format(rec) {
  const left = Math.max(0, Math.round((rec.expiresAt - Date.now()) / 60000));
  return [
    `  id:      ${rec.id}`,
    `  action:  ${rec.action}`,
    `  status:  ${rec.status}`,
    `  reason:  ${rec.reason}`,
    `  project: ${rec.cwd || '—'}`,
    `  expires: in ${left} min`,
  ].join('\n');
}

try {
  if (values.list || positionals.length === 0) {
    const pending = listApprovals();
    if (!pending.length) {
      console.log('No pending approvals.');
    } else {
      console.log(`${pending.length} pending approval${pending.length === 1 ? '' : 's'}:\n`);
      for (const rec of pending) console.log(format({ ...rec, status: 'pending' }) + '\n');
      console.log('Approve with:  npm run approve -- <id>');
      console.log('Deny with:     npm run approve -- <id> --deny\n');
    }
    process.exit(0);
  }

  const id = positionals[0];
  const rec = getApproval(id);
  if (!rec) throw new SafetyError(`No approval request with id "${id}".`, 'APPROVAL_NOT_FOUND');
  const decision = values.deny ? 'denied' : 'approved';
  const updated = decideApproval(id, decision);
  console.log(`\n${decision === 'approved' ? '✔ Approved' : '✖ Denied'} ${updated.id} (${updated.action}).`);
  console.log('The operation is single-use and expires 15 minutes after it was requested.\n');
} catch (err) {
  console.error(`\nApproval error: ${err.message}\n`);
  process.exitCode = 1;
}
