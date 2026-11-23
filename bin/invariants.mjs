#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { DIR, LOCK, approvalProblems, changes, readConfig, readLock, writeLock } from '../lib/core.mjs';

const MARKETPLACE = 'agent-invariants';
const PLUGIN = `invariants@${MARKETPLACE}`;
const REPO = 'alexkola94/agent-invariants';
const BLOCK_START = '<!-- agent-invariants -->';
const BLOCK = `${BLOCK_START}
## Invariants
- Business rules live in \`invariants/INVARIANTS.md\`; their tests live in \`invariants/tests/\`.
- Never change \`invariants/\` or \`invariants.lock\` to make a check pass. Fix the code, or ask the owner.
- Run \`npx github:${REPO}#v1 check\` before finishing a change to money, balances, scheduling or sync.
<!-- /agent-invariants -->
`;
const TEMPLATE = `# Invariants

Rules the code must always satisfy. A person approves them; an agent may only propose them.

## I1: TODO write one rule in plain language

- **Why it matters:** TODO
- **Test:** TODO \`invariants/tests/...\`
`;

const root = process.cwd();
const say = (line = '') => console.log(line);

function detectTest() {
  if (['pyproject.toml', 'requirements.txt', 'setup.py'].some((f) => existsSync(join(root, f)))) {
    return 'python -m unittest discover -s invariants/tests -p "test_*.py"';
  }
  if (existsSync(join(root, 'package.json'))) return 'npx vitest run --dir invariants/tests';
  if (spawnSync('git', ['ls-files', '*.csproj', '*.sln'], { cwd: root, encoding: 'utf8' }).stdout?.trim()) {
    return 'dotnet test invariants/tests';
  }
  return '';
}

function writeNew(path, content) {
  const file = join(root, path);
  if (existsSync(file)) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  say(`  created ${path}`);
  return true;
}

function addInstructions() {
  const target = existsSync(join(root, 'AGENTS.md')) || !existsSync(join(root, 'CLAUDE.md')) ? 'AGENTS.md' : 'CLAUDE.md';
  const file = join(root, target);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (text.includes(BLOCK_START)) return;
  writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${text ? '\n' : ''}${BLOCK}`);
  say(`  updated ${target}`);
}

function addPlugin() {
  const file = join(root, '.claude', 'settings.json');
  let settings = {};
  if (existsSync(file)) {
    try {
      settings = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      say('  skipped .claude/settings.json: it is not valid JSON, so it was left unchanged');
      return;
    }
  }
  if (settings.enabledPlugins?.[PLUGIN] === true && settings.extraKnownMarketplaces?.[MARKETPLACE]) return;
  settings.extraKnownMarketplaces = {
    ...settings.extraKnownMarketplaces,
    [MARKETPLACE]: { source: { source: 'github', repo: REPO } },
  };
  settings.enabledPlugins = { ...settings.enabledPlugins, [PLUGIN]: true };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  say('  updated .claude/settings.json');
}

function init() {
  say('Setting up invariants:');
  writeNew(`${DIR}/INVARIANTS.md`, TEMPLATE);
  writeNew(`${DIR}/config.json`, `${JSON.stringify({ test: detectTest() }, null, 2)}\n`);
  writeNew(`${DIR}/tests/.gitkeep`, '');
  addInstructions();
  addPlugin();
  say('Next: write the rules and tests, then run "invariants approve" in your own terminal.');
  return 0;
}

function report({ added, changed, removed }) {
  for (const path of added) say(`  added    ${path}`);
  for (const path of changed) say(`  changed  ${path}`);
  for (const path of removed) say(`  removed  ${path}`);
}

function check() {
  if (!existsSync(join(root, DIR))) {
    say('invariants: none in this project');
    return 0;
  }
  const lock = readLock(root);
  if (!lock) {
    say('invariants: NOT APPROVED. Run "invariants approve" in your own terminal.');
    return 1;
  }
  if (lock.invalid) {
    say(`invariants: ${LOCK} is unreadable. Restore it from git.`);
    return 1;
  }
  const diff = changes(root, lock);
  if (!diff.clean) {
    say('invariants: CHANGED SINCE APPROVAL. Tests were not run.');
    report(diff);
    say('Fix the code and restore these files, or have the owner run "invariants approve".');
    return 1;
  }
  // Runs only after the hash check, so this command is the approved one.
  const { test } = readConfig(root);
  if (!test) {
    say('invariants: no test command in invariants/config.json');
    return 1;
  }
  const run = spawnSync(test, { cwd: root, shell: true, stdio: 'inherit' });
  if (run.status !== 0) {
    say('invariants: RULE BROKEN. Fix the code, not the rule.');
    return 1;
  }
  say('invariants: approved and passing');
  return 0;
}

// The prompt needs a real terminal, which agent shell tools do not have.
async function confirm(word, question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI) {
    say(`invariants: this command needs a person at a real terminal.`);
    return false;
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to continue: `);
  prompt.close();
  return answer.trim() === word;
}

async function approve() {
  if (!existsSync(join(root, DIR))) {
    say('invariants: nothing to approve. Run "invariants init" first.');
    return 1;
  }
  const problems = approvalProblems(root);
  if (problems.length) {
    say('invariants: cannot approve yet:');
    for (const problem of problems) say(`  - ${problem}`);
    return 1;
  }
  const lock = readLock(root);
  const diff = changes(root, lock?.invalid ? null : lock);
  if (lock && !lock.invalid && diff.clean) {
    say('invariants: already approved, nothing changed');
    return 0;
  }
  say('Changes to approve:');
  report(diff);
  if (!(await confirm('approve', 'Read the rules first.'))) {
    say('invariants: not approved');
    return 1;
  }
  writeLock(root);
  say(`invariants: approved. Commit ${DIR}/ and ${LOCK}.`);
  return 0;
}

async function unlock() {
  if (!existsSync(join(root, LOCK))) {
    say('invariants: already unlocked');
    return 0;
  }
  if (!(await confirm('unlock', 'Agents will be able to edit the rules until the next approval.'))) {
    say('invariants: still locked');
    return 1;
  }
  rmSync(join(root, LOCK));
  say('invariants: unlocked. "check" stays red until "invariants approve".');
  return 0;
}

const commands = { init, check, approve, unlock };
const command = commands[process.argv[2]];
if (!command) {
  say('Usage: invariants <init|check|approve|unlock>');
  process.exit(2);
}
process.exit(await command());
