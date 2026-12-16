import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repository root (the builder itself). */
export const REPO_ROOT = path.resolve(here, '..');

/** All generated projects must live inside this root unless overridden. */
export const WORKSPACE_ROOT = path.resolve(process.env.BUILDER_WORKSPACE || REPO_ROOT);

export const TEMPLATE_ROOT = path.resolve(here, '..', 'templates', 'app');

export const BUILDER_STATE_DIR = path.resolve(WORKSPACE_ROOT, '.builder');

export const VERSION = '1.0.0';
