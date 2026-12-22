# agent-invariants

Business rules that a person approves and a coding agent has to satisfy.

An agent can pass its own tests and still charge a customer twice. This tool keeps a few critical rules next to the code, with property-based tests, and turns the check red if the rules or their tests change without approval.

## Requirements

- Node.js `>= 20`

## Install

Once per machine, for Claude Code:

```text
claude plugin marketplace add alexkola94/agent-invariants
claude plugin install invariants@agent-invariants
```

Once per project:

```text
npx github:alexkola94/agent-invariants#v1 init
```

Other agents need only the block that `init` adds to `AGENTS.md`.

## Commands

| Command | What it does |
|---|---|
| `init` | Adds `invariants/`, the agent instructions and the plugin setting. Safe to run twice. |
| `check` | Fails if the rules changed since approval, then runs their tests. |
| `approve` | Records the current rules and tests. Needs a person at a real terminal. |
| `unlock` | Lets an agent edit the rules again. `check` stays red until the next `approve`. |

`check` passes in a project that has no `invariants/` folder, so it is safe in shared scripts.

## In a project

```text
invariants/INVARIANTS.md   rules in plain language
invariants/tests/          one property-based test per rule
invariants/config.json     the command that runs them
invariants.lock            hashes of the approved files
```

## Repository layout

| Path | Role |
|---|---|
| `bin/invariants.mjs` | CLI entrypoint (`init`, `check`, `approve`, `unlock`) |
| `lib/core.mjs` | Core hashing, lock verification, and project setup logic |
| `hooks/` | Claude Code PreToolUse edit guard (`guard.mjs`, `hooks.json`) |
| `skills/invariants/` | Agent skill instructions (`SKILL.md`) |
| `.claude-plugin/` | Claude Code plugin and marketplace manifests |
| `examples/` | Example project invariants (`claude-meter`) |
| `test/` | Node test suite (`cli.test.mjs`) |

## Development and testing

```sh
npm test
git config core.hooksPath .githooks  # optional: run tests before every push
```

## Limits

- The lock detects changes. It cannot stop an agent with shell access from rewriting the lock, but that rewrite shows up in the diff.
- The edit hook is a guardrail for honest mistakes. Shell commands can go around it.
- It protects only the rules someone wrote down.
- Property-based tests search many cases. They do not prove a rule for all cases.
- It is overkill for plain CRUD apps and static sites.

## License

MIT — see [LICENSE](LICENSE).

Also available on Agensi: https://www.agensi.io/skills/agent-invariants
