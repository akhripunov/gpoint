# Memory Agent ghost handling

The deployed Mac Memory Agent client has a separately maintained source version.
The patch targets SHA-256 `9a8b1c400ee414c4ed728baa72a2ee385a40958e08428addc6724d2b07c9d858` of its `src/index.ts`.
It adds correlated terminal-ghost handling and two offline tests. Apply only to
a copy of that exact source and review before any separately authorized local
MCP installation. The existing live agent and pending state were not touched.
The repository's older standalone MCP entry point is updated independently.
