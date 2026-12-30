# Memory Agent ghost handling

The deployed Mac Memory Agent client has a separately maintained source version.
The patch targets SHA-256 `9a8b1c400ee414c4ed728baa72a2ee385a40958e08428addc6724d2b07c9d858` of its `src/index.ts`.
It adds correlated terminal-ghost handling and two offline tests. Apply only to
a copy of that exact source and review before any separately authorized local
MCP installation. The existing live agent and pending state were not touched.
The repository's older standalone MCP entry point is updated independently.

## Owner relationship reset

`memory-agent-owner-reset.patch` targets SHA-256
`a23c29f4f0919b825543e3f10216b3ea333c1dd05d121506de802a52b43eb556`
of the separately maintained Memory Agent `src/index.ts`. Apply to a copy and
run the added offline test before any separately authorized installation.
The tool requests a one-use Telegram confirmation for the current scoped
connection. It never receives a backup proof or executes the archive. The
protected VPS operator uses `prepare-owner-test-reset-backup.py` with
`--execute-request-id` only after a fresh verified restore and explicit
approval. A failed or uncertain execution requires inspection of the existing
reset fence before any retry. No new MCP or credential store is required.
