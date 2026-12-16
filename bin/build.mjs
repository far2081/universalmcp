#!/usr/bin/env node
/**
 * Universal MCP Builder — one-prompt command line.
 *
 *   node bin/build.mjs "Build me an online store"
 *   node bin/build.mjs "A small restaurant with bookings" --dir examples/bistro
 *
 * Runs exactly the same pipeline as the MCP tool: plan → scaffold → artwork →
 * database → static check → integration tests → report.
 */
import { parseArgs } from 'node:util';
import { buildProject } from '../src/pipeline.mjs';
import { WORKSPACE_ROOT } from '../src/config.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    archetype: { type: 'string' },
    force: { type: 'boolean', default: false },
    images: { type: 'string', default: 'generated' },
    'no-verify': { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help || positionals.length === 0) {
  console.log(`Universal MCP Builder ${'1.0.0'}

Usage:
  node bin/build.mjs "<one-line business request>" [options]

Options:
  --dir <path>          Output directory, relative to the workspace (default: brand slug)
  --archetype <name>    ecommerce | school | hospital | restaurant | crm | erp | inventory | generic
  --force               Reuse a non-empty directory (only generated projects are touched)
  --images <source>     generated (default, original SVG) | openverse (CC photos + attribution)
  --no-verify           Skip static checks and tests (not recommended)
  --json                Print the full machine-readable build result
  -h, --help            Show this help

Examples:
  node bin/build.mjs "Build me an online store"
  node bin/build.mjs "Build a school site with admissions" --dir examples/school
  node bin/build.mjs "CRM for a design agency" --archetype crm

Workspace: ${WORKSPACE_ROOT}
`);
  process.exit(values.help ? 0 : 1);
}

const prompt = positionals.join(' ');
const fantasy = (n) => `${(n / 1000).toFixed(1)}s`;

try {
  if (!values.json) {
    console.log(`\n  Universal MCP Builder\n  ─────────────────────\n  Request: ${prompt}\n`);
  }
  const result = await buildProject({
    prompt,
    target: values.dir,
    archetype: values.archetype,
    force: values.force,
    imageSource: values.images === 'openverse' ? 'openverse' : 'generated',
    verify: !values['no-verify'],
  });

  if (values.json) {
    console.log(JSON.stringify({ ...result, files: result.files.slice(0, 200) }, null, 2));
  } else {
    console.log(`  Project:   ${result.relativeDir}`);
    console.log(`  Archetype: ${result.plan.label}`);
    console.log(`  Files:     ${result.files.length} (${result.database.items} seeded items, ${result.images.count} images)`);
    console.log(`  Database:  ${result.database.database}`);
    if (result.database.admin?.credentialsFile) {
      console.log(`  Admin:     ${result.database.admin.email} — password written to ${result.database.admin.credentialsFile}`);
    } else if (result.database.admin?.email) {
      console.log(`  Admin:     ${result.database.admin.email} (existing account)`);
    }
    console.log('');
    console.log('  Steps:');
    for (const step of result.steps) {
      console.log(`   ${step.ok ? '✔' : '✖'} ${step.name.padEnd(14)} ${fantasy(step.durationMs)}`);
    }
    if (result.repaired) console.log('   ↻ repair loop ran before final verification');
    console.log('');
    if (!values['no-verify']) {
      if (result.verification.staticCheck.summary) {
        const s = result.verification.staticCheck.summary;
        console.log(`  Static check: ${result.verification.staticCheck.ok ? 'PASS' : 'FAIL'} — ${s.modulesChecked} modules, ${s.images} images, ${s.failures} failures`);
      }
      if (result.verification.tests.summary) {
        const t = result.verification.tests.summary;
        console.log(`  Tests:        ${result.verification.tests.ok ? 'PASS' : 'FAIL'} — ${t.pass}/${t.tests} passed, ${t.fail} failed (${t.durationMs} ms)`);
      }
      console.log('');
    }
    if (result.verified) {
      console.log(`  ✔ VERIFIED in ${fantasy(result.durationMs)}. Report: ${result.reportRelative}`);
      console.log('');
      console.log('  Next:');
      for (const line of result.nextSteps) console.log(`    ${line}`);
    } else if (!values['no-verify']) {
      console.log(`  ✖ NOT VERIFIED. See ${result.reportRelative} for captured output.`);
      if (result.verification.tests.output) {
        console.log('\n' + result.verification.tests.output.split('\n').slice(-40).join('\n'));
      }
    } else {
      console.log(`  Build written without verification in ${fantasy(result.durationMs)}.`);
    }
    console.log('');
  }
  process.exitCode = result.verified || values['no-verify'] ? 0 : 1;
} catch (err) {
  console.error(`\n  Build failed: ${err.message}\n`);
  if (process.env.DEBUG) console.error(err.stack);
  process.exitCode = 1;
}
