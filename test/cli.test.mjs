import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { approvalProblems, writeLock } from '../lib/core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '..', 'bin', 'invariants.mjs');
const guard = join(here, '..', 'hooks', 'guard.mjs');
let root;

const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', input: '' });
const hook = (file_path) => spawnSync(process.execPath, [guard], {
  encoding: 'utf8', input: JSON.stringify({ cwd: root, tool_input: { file_path } }),
}).stdout;

function approvedProject(testCommand = 'node -e "process.exit(0)"') {
  run('init');
  writeFileSync(join(root, 'invariants/INVARIANTS.md'), '# Invariants\n\n## I1: Never charge twice\n');
  writeFileSync(join(root, 'invariants/tests/test_rule.py'), '# rule test\n');
  writeFileSync(join(root, 'invariants/config.json'), JSON.stringify({ test: testCommand }));
  writeLock(root);
}

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'invariants-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('a project without invariants passes untouched', () => {
  assert.equal(run('check').status, 0);
  assert.equal(existsSync(join(root, 'invariants')), false);
});

test('init creates the files and keeps existing instructions and settings', () => {
  writeFileSync(join(root, 'AGENTS.md'), '# Mine\n');
  run('init');
  run('init');
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  assert.ok(agents.startsWith('# Mine\n'));
  assert.equal(agents.split('<!-- agent-invariants -->').length, 2);
  const settings = JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'));
  assert.equal(settings.enabledPlugins['invariants@agent-invariants'], true);
});

test('init leaves a broken settings file alone', () => {
  spawnSync('git', ['init', '-q'], { cwd: root });
  run('init');
  writeFileSync(join(root, '.claude/settings.json'), '{broken');
  rmSync(join(root, 'AGENTS.md'));
  assert.equal(run('init').status, 0);
  assert.equal(readFileSync(join(root, '.claude/settings.json'), 'utf8'), '{broken');
});

test('an unapproved draft is red', () => {
  run('init');
  assert.equal(run('check').status, 1);
});

test('the template cannot be approved', () => {
  run('init');
  assert.ok(approvalProblems(root).length >= 2);
  assert.equal(run('approve').status, 1);
  assert.equal(existsSync(join(root, 'invariants.lock')), false);
});

test('approve refuses without a real terminal', () => {
  run('init');
  writeFileSync(join(root, 'invariants/INVARIANTS.md'), '## I1: Never charge twice\n');
  writeFileSync(join(root, 'invariants/tests/test_rule.py'), '# rule test\n');
  writeFileSync(join(root, 'invariants/config.json'), '{"test":"node -v"}');
  const result = run('approve');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /real terminal/);
  assert.equal(existsSync(join(root, 'invariants.lock')), false);
});

test('unlock refuses without a real terminal', () => {
  approvedProject();
  assert.equal(run('unlock').status, 1);
  assert.equal(existsSync(join(root, 'invariants.lock')), true);
});

test('approved and passing is green', () => {
  approvedProject();
  assert.equal(run('check').status, 0);
});

test('a failing rule test is red', () => {
  approvedProject('node -e "process.exit(3)"');
  const result = run('check');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /RULE BROKEN/);
});

for (const [name, change] of [
  ['weakened rule', () => appendFileSync(join(root, 'invariants/INVARIANTS.md'), 'unless busy\n')],
  ['weakened test', () => writeFileSync(join(root, 'invariants/tests/test_rule.py'), 'pass\n')],
  ['deleted test', () => rmSync(join(root, 'invariants/tests/test_rule.py'))],
  ['added test', () => writeFileSync(join(root, 'invariants/tests/test_extra.py'), 'pass\n')],
]) {
  test(`${name} is detected before tests run`, () => {
    approvedProject();
    change();
    const result = run('check');
    assert.equal(result.status, 1);
    assert.match(result.stdout, /CHANGED SINCE APPROVAL/);
  });
}

test('a swapped test command is not executed', () => {
  approvedProject();
  const marker = join(root, 'ran');
  writeFileSync(join(root, 'invariants/config.json'), JSON.stringify({
    test: `node -e "require('fs').writeFileSync(${JSON.stringify(marker)},'x')"`,
  }));
  assert.equal(run('check').status, 1);
  assert.equal(existsSync(marker), false);
});

test('a damaged or deleted lock is red', () => {
  approvedProject();
  writeFileSync(join(root, 'invariants.lock'), 'nope');
  assert.equal(run('check').status, 1);
  rmSync(join(root, 'invariants.lock'));
  assert.equal(run('check').status, 1);
});

test('line endings alone do not break an approval', () => {
  approvedProject();
  const file = join(root, 'invariants/INVARIANTS.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  assert.equal(run('check').status, 0);
});

test('generated files do not break an approval', () => {
  approvedProject();
  spawnSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(join(root, 'invariants/tests/__pycache__'))})`]);
  writeFileSync(join(root, 'invariants/tests/__pycache__/x.pyc'), 'x');
  assert.equal(run('check').status, 0);
});

test('the hook blocks locked files only', () => {
  approvedProject();
  assert.match(hook(join(root, 'invariants/INVARIANTS.md')), /"deny"/);
  assert.match(hook(join(root, 'invariants.lock')), /"deny"/);
  assert.equal(hook(join(root, 'src/app.py')), '');
  assert.equal(hook(join(root, 'invariants-notes.md')), '');
});

test('the hook allows drafting before the first approval', () => {
  run('init');
  assert.equal(hook(join(root, 'invariants/INVARIANTS.md')), '');
});
