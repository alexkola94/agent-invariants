---
name: invariants
description: Propose, test and respect a project's locked business rules. Use when a change touches payments, balances, budgets, quotas, scheduling, retries, queues or sync, when a project has an invariants/ folder, or when the user asks for invariants or business rules.
---

# Invariants

A person owns the rules. You may propose them and write their tests, but you never approve them.

## If the project has `invariants.lock`

1. Read `invariants/INVARIANTS.md` before changing related code.
2. Run `npx github:alexkola94/agent-invariants#v1 check` before you finish.
3. If a rule fails, fix the code. Never edit `invariants/` or `invariants.lock`, by any tool, to get a pass.
4. If a rule looks wrong, stop and tell the owner why. Only the owner can run `invariants unlock`.

## If the project has no invariants

Propose them only when the work touches real business logic. Skip plain CRUD and static sites.

1. Propose 3-5 rules in the owner's language. Each is one sentence a non-programmer can judge.
2. Describe what must always hold, taken from the product's purpose. Do not derive rules from what the code does today, or the rule will only confirm the code.
3. Wait for the owner's answer before creating files.
4. Run `init`, write the agreed rules as `## I1: ...` headings, and add one test per rule in `invariants/tests/`.
5. Use property-based tests: Hypothesis (Python), fast-check (TypeScript), CsCheck or FsCheck (.NET).
6. Prove each test can fail by breaking the code in a scratch copy. Report the result.
7. Ask the owner to run `invariants approve` in their own terminal. Never run around that prompt.
