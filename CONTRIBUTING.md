# Contributing

## Setup

Use Bun 1.4.0 or newer. Node, npm, yarn and pnpm are not supported and their lockfiles are not accepted. You also need `tmux` for the agent tests.

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
bun install --frozen-lockfile
bun run check
```

`bun run check` runs `format:check`, `lint`, `typecheck` and `test`. It must pass before you open a pull request, and CI runs the same command. Two more CI jobs run `bun run unused` (knip: unused files, exports and dependencies) and `bun run dup` (jscpd: copy-pasted code); run them too when you add or move code.

### The database tests

The test suite runs the hub's storage tests against SQLite and PostgreSQL. The PostgreSQL ones need a server and are skipped without one. Point `SCHERFF_TEST_PG_URL` at a throwaway database before you run the full suite:

```sh
docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:18
SCHERFF_TEST_PG_URL=postgres://postgres:postgres@localhost:5432/postgres bun test
```

Each test creates a fresh database named `scherff_t_<id>` on that server and drops it afterwards, so the user in the URL needs the right to create databases; use a throwaway server, not one you care about. CI also sets `SCHERFF_REQUIRE_PG=1` and `SCHERFF_REQUIRE_TMUX=1`, which turn a missing PostgreSQL or tmux into a failure instead of a skip.

Format with `bun run format`. Markdown is formatted with Prettier too.

## Code rules

Enforced by ESLint:

- No `any`. Type-aware `strictTypeChecked` rules apply.
- At most 400 lines per file and 60 lines per function (blank lines and comments are not counted). The function limit is off in `packages/*/test/**`, where a `describe` callback only groups tests; the file limit still applies, so split large test files by topic.
- Cyclomatic complexity of at most 15.

Formatting is fixed by Prettier (no semicolons, single quotes, print width 160). Run `bun run format` to apply it.

Code and identifiers are in English. Do not add code comments (including docblocks); make names and structure carry the meaning. Do not disable a lint rule without a reason that a reviewer can accept.

The knip and jscpd configs are `knip.json` and `.jscpd.json`. New code must not add unused exports or copies of existing code; share the code instead.

## Package boundaries

An import outside this table is a lint error. The table lives in `scripts/boundaries.ts`; a new package must be added there, and a test checks that its `package.json` dependencies match.

| Package                           | May import        |
| --------------------------------- | ----------------- |
| `protocol`                        | nothing           |
| `sdk`                             | `protocol`        |
| `core`                            | `protocol`, `sdk` |
| `agent`                           | `protocol`        |
| `adapter-web`, `adapter-telegram` | `sdk`, `protocol` |
| `cli`                             | any package       |

## Tests

Tests live next to the package they cover, in `packages/<package>/test`. Repository-wide checks live in `test/`. A test that fails intermittently is a bug; fix its cause instead of retrying it.

## Where to help

The roadmap in the [README](README.md#roadmap--contributions-welcome) lists what is open: an iPhone app, OpenAI Codex CLI support, direct Claude API and Gemini API agents, native Windows support, more plugins and a Linux or Windows desktop app. Open an issue before you start so the approach can be agreed first.

## Windows

The agent and the hub support macOS and Linux only; Windows runs through WSL2. Native Windows support (service installation, tmux alternative, paths) is open for contributors: open an issue to agree on the approach before you start.

## Commits and pull requests

Commit messages are one plain English sentence with no prefix (no `feat:`, no ticket numbers) and no trailers. Keep each pull request to one change, and keep commits small and logical. Describe in the pull request what changed and how you checked it; the template asks for it.

## Conduct and security

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in issues.
