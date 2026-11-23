#!/usr/bin/env node
// Guardrail only: shell commands can bypass it. `invariants check` is what detects a change.
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export function isLocked(filePath, cwd = process.cwd()) {
  const target = resolve(cwd, filePath);
  for (let dir = dirname(target); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'invariants.lock'))) {
      const path = relative(dir, target).replaceAll('\\', '/').toLowerCase();
      if (path === 'invariants.lock' || path.startsWith('invariants/')) return true;
    }
    if (dir === dirname(dir)) return false;
  }
}

let input = '';
for await (const chunk of process.stdin) input += chunk;
try {
  const event = JSON.parse(input);
  const filePath = event.tool_input?.file_path ?? event.tool_input?.notebook_path;
  if (filePath && isLocked(filePath, event.cwd)) {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'Invariants are locked. Fix the code instead, or ask the owner to run "invariants unlock".',
      },
    }));
  }
} catch {
  // A broken event must not stop normal editing; `invariants check` still catches a real change.
}
