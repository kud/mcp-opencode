# Changelog

All notable changes to this project are documented here.

---

## 2.3.0 — 2026-12-11

### Highlights

- Sandboxed instances can now reach chosen Unix sockets, such as a local message bus an MCP server of the instance connects to: list them in `MCP_OPENCODE_SANDBOX_UNIX_SOCKETS` (absolute or `~/` paths). Unset, srt still blocks every Unix socket. ([1b940c9](https://github.com/kud/mcp-opencode/commit/1b940c92be77315f78b02a13dd428aa59ca0bc6c))
- `MCP_OPENCODE_TOOL_DENY` denies tools on every headless instance, so an MCP tool your own config sets to `ask` no longer hangs a run waiting for an answer nobody can give. ([1b940c9](https://github.com/kud/mcp-opencode/commit/1b940c92be77315f78b02a13dd428aa59ca0bc6c))

---

## 2.2.1 — 2026-12-10

### Fixes

- Shell commands that use zsh here-docs now work inside sandboxed instances (`MCP_OPENCODE_SANDBOX=srt`), which get a private writable temp folder that is removed when the instance stops. ([a535041](https://github.com/kud/mcp-opencode/commit/a53504128f3f6957f694c4bf3234b3b706beaf8d))

---

## 2.2.0 — 2026-12-10

### Highlights

- One instance can now be given an opt-in push and PR seat, enabled with `MCP_OPENCODE_GITHUB_PROVIDER` and `MCP_OPENCODE_GITHUB_ALLOW`, so it can run allowed `git push` and `gh pr` commands. Other instances keep stripped credentials, force-pushes stay denied, and the seat refuses to start without a `gh` token. ([7c44537](https://github.com/kud/mcp-opencode/commit/7c4453763723af3eaac09211376245c82701b72c))

---

## 2.1.1 — 2026-12-09

### Highlights

- Copilot Enterprise seats now work under `MCP_OPENCODE_SANDBOX=srt`: sandboxed instances can reach `api.enterprise.githubcopilot.com`, so their models no longer fail with a proxy 403. ([54fdc4d](https://github.com/kud/mcp-opencode/commit/54fdc4d1a3ac3d0ab829e7c5885e234c2ddca7e2))

---

## 2.1.0 — 2026-10-28

### Highlights

- Sandboxed instances can now reach `openrouter.ai`, so `openrouter/*` models work under `MCP_OPENCODE_SANDBOX=srt`. The README's allowed-network list is updated to match. ([a579edd](https://github.com/kud/mcp-opencode/commit/a579edd0c182e73c74bc19252150dc906898b6dd))

---

## 2.0.0 — 2026-10-21

### Breaking Changes

- Requires opencode v2 (`@opencode/cli`); v1 is no longer supported. The server now talks to opencode through `@opencode/client` instead of the v1 SDK. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))
- The `attach` command printed for headless instances is now `opencode --server <url> --session <id>`, with the password passed as `OPENCODE_PASSWORD`. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))
- `port` now selects a server, not a TUI window. `MCP_OPENCODE_URL` defaults to the background service, and the new `MCP_OPENCODE_PASSWORD` covers a server of your own. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))
- `send` with `agent` or `model` now switches the session for later turns too, and `wait` reports changed files across the whole session. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))

Tool names and arguments are unchanged.

### Highlights

- Headless instances use opencode v2's native permissions, with broader denies: `git push`, `git remote` and `git reset --hard` in any form (`git -C`, `env`, `cd &&`), plus `gh` and `npm publish`. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))
- Every deny is also enforced as a policy, so a repository's own opencode config cannot allow it back. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))
- Instances are recorded in a state file with a per-instance password, written owner-only (`0600`); `list_instances` leaves passwords out. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))

### Security

- The sandbox blocks reads of the background service's state file, which holds its password. ([2ab58e5](https://github.com/kud/mcp-opencode/commit/2ab58e5a2a4694be92dc943208927af0f1225ac0))

---

## 1.8.0 — 2026-10-03

### Highlights

- Headless instances can now run inside an OS sandbox: set `MCP_OPENCODE_SANDBOX=srt` and `opencode serve` is wrapped in `srt` (@anthropic-ai/sandbox-runtime). Opt-in, off by default. ([0455a27](https://github.com/kud/mcp-opencode/commit/0455a272572d472f80384436d8d966116354cc42))
- Each sandboxed instance gets its own generated settings: writes only to its directory, git dirs, opencode's own dirs and temp dirs; credential paths unreadable; network limited to opencode model endpoints, GitHub, npm and localhost. ([0455a27](https://github.com/kud/mcp-opencode/commit/0455a272572d472f80384436d8d966116354cc42))
- `MCP_OPENCODE_SANDBOX_SETTINGS` swaps in your own settings file, and the instance refuses to start rather than run unsandboxed when `srt` is missing. ([0455a27](https://github.com/kud/mcp-opencode/commit/0455a272572d472f80384436d8d966116354cc42))
- Sandboxed instances also carry extra bash denies, and `list_instances` now shows `sandbox` for each one. ([0455a27](https://github.com/kud/mcp-opencode/commit/0455a272572d472f80384436d8d966116354cc42))

---

## 1.7.0 — 2026-10-03

### Highlights

- Headless jobs can now fall back to another model when the current one stalls or fails: set `MCP_OPENCODE_MODEL_FALLBACK` to an ordered list of models, filtered through the existing allowlist. ([0d4319f](https://github.com/kud/mcp-opencode/commit/0d4319f8c888adba13a1a892e83631db6362e4e5))
- A per-job watchdog moves to the next model and re-prompts the same session when it sits in `retry` past `MCP_OPENCODE_RETRY_TIMEOUT_SECONDS` (default 90) or ends in a provider error. ([0d4319f](https://github.com/kud/mcp-opencode/commit/0d4319f8c888adba13a1a892e83631db6362e4e5))
- `wait` now reports `retry` as its own status, and both `wait` and `list_instances` show the current `model` and any `fallbacks` taken. ([0d4319f](https://github.com/kud/mcp-opencode/commit/0d4319f8c888adba13a1a892e83631db6362e4e5))

---

## 1.6.0 — 2026-10-02

### Highlights

- New headless instance tools (`start_instance`, `task`, `wait`, `list_instances`, `stop_instance`) let an assistant spin up its own opencode instance, hand it a job and collect the result without a TUI. ([38aae8b](https://github.com/kud/mcp-opencode/commit/38aae8b50359a21d610db9e91fb0f9742af14297))
- Guard rails and a background reaper keep those instances in check, and `~/.local/state/mcp-opencode/instances.json` records what is running in a documented, stable shape that other tools can read. ([38aae8b](https://github.com/kud/mcp-opencode/commit/38aae8b50359a21d610db9e91fb0f9742af14297))
- `query` now waits for the background server to actually be ready instead of sleeping a fixed two seconds, so it starts faster when the server is quick and no longer fails when it is slow. ([38aae8b](https://github.com/kud/mcp-opencode/commit/38aae8b50359a21d610db9e91fb0f9742af14297))

### Fixes

- The MCP server now reports its real version from `package.json` rather than a hardcoded `1.0.0`. ([38aae8b](https://github.com/kud/mcp-opencode/commit/38aae8b50359a21d610db9e91fb0f9742af14297))

<details>
<summary>Internal (1 commit)</summary>

- Upgraded `@opencode-ai/sdk` to 1.18.34 and migrated to its v2 client.

</details>

---

## 1.5.0 — 2026-09-28

### Highlights

- `send` now takes an optional `model` (provider/model) to use a different model for that one message, checked against the same `MCP_OPENCODE_MODEL_ALLOW`/`BLOCK` filters as `query`; leave it out and the session keeps using its own model as before. ([9deeb9d](https://github.com/kud/mcp-opencode/commit/9deeb9d75279eef8a7cff24db3fe7747b34780fb))

<details>
<summary>Internal (1 commit)</summary>

- Fixed test isolation so a caller's `MCP_OPENCODE_MODEL` no longer leaks into the test suite.

</details>

---

## 1.4.0 — 2026-09-28

### Highlights

- The model `query` uses is now configurable via `MCP_OPENCODE_MODEL`, instead of being fixed to `github-copilot/gpt-4.1`; the default is unchanged when the variable is unset. Documented in the README's configuration table. ([fedb97e](https://github.com/kud/mcp-opencode/commit/fedb97eaee2836e8f96aa2b493842167597006a9))

---

## 1.3.0 — 2026-09-28

### Highlights

- The MCP now auto-discovers every opencode window that's listening on a local port (`lsof` plus a probe), so several windows work at once instead of just one. ([b7bf3df](https://github.com/kud/mcp-opencode/commit/b7bf3df91496c8a2e11f6aade8c8196423f7f94c))
- `list_sessions` shows sessions across all discovered windows, with the port(s) each one is open on, and `send`/`read` now route to the window that actually owns the session — with an optional `port` to pick one explicitly when a session is open in more than one. ([b7bf3df](https://github.com/kud/mcp-opencode/commit/b7bf3df91496c8a2e11f6aade8c8196423f7f94c))
- `query` and `list_models` keep using the MCP's own background server on port 4096, so throwaway one-off sessions never land in one of your real windows. A plain `opencode` with no serve flag opens no port and won't be discovered — the README now walks through this step by step, with a copy-paste `oc` shell function to launch opencode so it's discoverable. ([b7bf3df](https://github.com/kud/mcp-opencode/commit/b7bf3df91496c8a2e11f6aade8c8196423f7f94c))

---

## 1.2.0 — 2026-09-28

### Highlights

- New `list_sessions`, `send` and `read` tools let an assistant hold a conversation with a live opencode session — messages sent this way show up in the opencode TUI too, so you can watch or join in from either side. ([1b29cb4](https://github.com/kud/mcp-opencode/commit/1b29cb4fc1fd565d70e3b3b6fdfecefebfc67dfe))
- New `MCP_OPENCODE_URL` and `MCP_OPENCODE_SEND_TIMEOUT` environment variables give control over which server to talk to and how long a send can take before timing out. ([1b29cb4](https://github.com/kud/mcp-opencode/commit/1b29cb4fc1fd565d70e3b3b6fdfecefebfc67dfe))

### Fixes

- A spawned `opencode serve` now starts on the port you configured instead of a random one, so `MCP_OPENCODE_URL` and friends actually point at the server that's running. ([1b29cb4](https://github.com/kud/mcp-opencode/commit/1b29cb4fc1fd565d70e3b3b6fdfecefebfc67dfe))
- Model allow/block filtering was silently a no-op — tests set `OPENCODE_MODEL_ALLOW`/`BLOCK` while the code read the `MCP_`-prefixed names, so every model was allowed regardless of configuration. Env var names are now aligned with the documented `MCP_OPENCODE_MODEL_ALLOW`/`BLOCK` contract. ([b818c5f](https://github.com/kud/mcp-opencode/commit/b818c5fc3cab55bf30e8ab15a21a2e4e9c60cb97))

<details>
<summary>Internal (4 commits)</summary>

- Added a CI workflow running typecheck, build and test on pull requests and pushes to main.
- Fixed the npm OIDC release workflow pattern.
- Split the README into multi-page docs, slimmed the top-level README, and aligned it with the canonical kud-site shape.

</details>

---
