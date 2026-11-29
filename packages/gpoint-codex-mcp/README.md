# GPoint Dialogue Lab MCP

Uses the existing GPoint message API and stock Eros. No direct LLM calls.
The normal Models Hub connection is unchanged. Credentials and unresolved
message IDs are stored only in the running local memory agent, not Keychain.
Use the existing authorized Swift memory agent; never copy live tokens.

For a test persona, an authenticated allowlisted OWNER administrator creates a
DRAFT persona via POST /admin/test-personas with displayName, eros-test-* slug,
and a native Eros Character v1.1 card. It is provisioned by the existing job.
The exact returned ID must be configured in GPOINT_CODEX_TEST_CREATOR_IDS
through the approved deployment configuration. This route uses the normal
administrator session; existing creator-scoped MCP grants do not confer
administrative authority. A newly authorized, allowlisted test-only connection can
create additional hidden drafts via create_test_persona, subject to administrator
role and exact server checks; the initial bootstrap uses the administrator API.
Creation never extends the allowlist.

After provisioning, use connect_test_persona, approve the one-time Telegram
link, finish_gpoint_connection, then begin_test_persona_scenario. Use up to
20 turns per block, send_models_hub_scenario_turn sequentially, and stop the
scenario before switching. If delivery is uncertain, resume_pending_gpoint_message
must reuse the same ID; do not send a replacement. Test personas have distinct
Eros user UUIDs, including separate user-scoped insights, and are not public.
The normal connection still uses connect_gpoint with models-hub.
