import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DIR = 'invariants';
export const LOCK = 'invariants.lock';
const GENERATED = new Set(['__pycache__', '.hypothesis', '.pytest_cache', 'node_modules', 'bin', 'obj']);

function walk(root, relative = DIR) {
  const out = [];
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
    if (GENERATED.has(entry.name) || entry.name.endsWith('.pyc')) continue;
    const path = `${relative}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(root, path));
    else out.push(path);
  }
  return out;
}

// Line endings are normalised so one approval holds on both Windows and Linux.
function hash(file) {
  const text = readFileSync(file).toString('latin1').replace(/\r\n/g, '\n');
  return createHash('sha256').update(text, 'latin1').digest('hex');
}

export function fingerprint(root) {
  return Object.fromEntries(walk(root).sort().map((path) => [path, hash(join(root, path))]));
}

export function readLock(root) {
  const file = join(root, LOCK);
  if (!existsSync(file)) return null;
  try {
    const lock = JSON.parse(readFileSync(file, 'utf8'));
    return lock.version === 1 && lock.files && typeof lock.files === 'object' ? lock : { invalid: true };
  } catch {
    return { invalid: true };
  }
}

export function changes(root, lock = readLock(root)) {
  const now = fingerprint(root);
  const before = lock?.files ?? {};
  const added = Object.keys(now).filter((p) => !(p in before));
  const removed = Object.keys(before).filter((p) => !(p in now));
  const changed = Object.keys(now).filter((p) => p in before && now[p] !== before[p]);
  return { added, changed, removed, clean: !added.length && !changed.length && !removed.length };
}

export function readConfig(root) {
  try {
    return JSON.parse(readFileSync(join(root, DIR, 'config.json'), 'utf8'));
  } catch {
    return {};
  }
}

// Returns the reasons a draft cannot be approved yet: a rule with no test protects nothing.
export function approvalProblems(root) {
  const problems = [];
  const rulesFile = join(root, DIR, 'INVARIANTS.md');
  const rules = existsSync(rulesFile) ? readFileSync(rulesFile, 'utf8') : '';
  if (!/^## I\d+:/m.test(rules)) problems.push('INVARIANTS.md has no rule (expected a "## I1: ..." heading)');
  if (/^## I\d+:.*\bTODO\b/m.test(rules)) problems.push('INVARIANTS.md still has a TODO rule');
  const tests = Object.keys(fingerprint(root)).filter((p) => p.startsWith(`${DIR}/tests/`) && !p.endsWith('.gitkeep'));
  if (!tests.length) problems.push('invariants/tests/ has no test');
  if (!readConfig(root).test) problems.push('invariants/config.json has no "test" command');
  return problems;
}

export function writeLock(root) {
  const lock = { version: 1, approvedAt: new Date().toISOString(), files: fingerprint(root) };
  writeFileSync(join(root, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
  return lock;
}
