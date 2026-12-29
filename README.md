<div align="center">

<img src="assets/icon.svg" width="128" alt="opencode MCP icon" />

# opencode MCP

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=node.js&logoColor=white)
![npm](https://img.shields.io/npm/v/@kud/mcp-opencode?style=flat-square&color=CB3837)
![MIT](https://img.shields.io/badge/licence-MIT-22C55E?style=flat-square)

**MCP server for opencode — query github-copilot models via a persistent opencode server.**

<a href="https://kud.io/projects/mcp-opencode">Website</a> · <a href="https://kud.io/projects/mcp-opencode/docs">Documentation</a>

</div>

## Features

- **No API key** — prompts go through your local opencode server, so your MCP client never holds a provider credential
- **Any model you've configured** — GPT, Claude, Gemini or whatever else opencode knows about, with allow and block lists to keep the expensive ones out
- **Live sessions** — `list_sessions`, `send` and `read` hold a conversation with a session open in your TUI, and the exchange shows up there as it happens
- **Headless jobs** — `start_instance`, `task` and `wait` run work on a private opencode server, with guard rails (no `git push`, no credentials, no permission prompts), fallback models and an optional OS sandbox
- **Starts by itself** — `query` and `list_models` start opencode's background service if it isn't running, the way the TUI does
- **Leaves nothing behind** — each `query` creates its own opencode session and deletes it afterwards

## Install

```sh
npm install -g @kud/mcp-opencode
```

Requires Node.js 20 or later and [opencode](https://opencode.ai) 2.x (`npm i -g @opencode/cli`) with at least one provider configured. For opencode 1.x, stay on `@kud/mcp-opencode@1`.

## Usage

Ask your assistant for a second opinion and it calls `query`:

```console
> Ask GPT-4.1 what could go wrong if I cache the basket total for an hour.

query  model: github-copilot/gpt-4.1
  Three things: a price change won't show until the hour is up, a voucher
  added in another tab is ignored, and a cache key without the user ID
  shows one shopper another shopper's total.
```

## Configuration

It works with any MCP-compatible client: Claude Desktop, Cursor, Cline, Zed, Continue and others. Register it in your client's MCP configuration:

```json
{
  "mcpServers": {
    "opencode": {
      "command": "npx",
      "args": ["-y", "@kud/mcp-opencode"],
      "env": {
        "MCP_OPENCODE_MODEL_ALLOW": "github-copilot/*"
      }
    }
  }
}
```

The `env` block is optional: this one limits the server to Copilot models. Where the file lives depends on the client; Claude Desktop, for example, uses `claude_desktop_config.json` (Settings → Developer → Edit Config).

The rest is in the documentation:

- [Tools](https://kud.io/projects/mcp-opencode/docs/tools) — all ten, with their parameters, the guard rails and sandboxing
- [How it works](https://kud.io/projects/mcp-opencode/docs/how-it-works) — live sessions, headless jobs, the GitHub seat, the instance registry and every environment variable
- [Model filtering](https://kud.io/projects/mcp-opencode/docs/model-filtering) — allow and block lists, and job fallbacks
- [Troubleshooting](https://kud.io/projects/mcp-opencode/docs/troubleshooting)

<!-- landing:skip -->

## Development

```sh
git clone https://github.com/kud/mcp-opencode.git
cd mcp-opencode
npm install
npm run dev      # run from source with tsx
npm run build    # compile to dist/
npm test         # run the Vitest suite
npm run inspect  # open the MCP Inspector against the build
```

The repository's `.mcp.json` connects Claude Code to your dev build.

<!-- landing:/skip -->

📚 **Full documentation → [mcp-opencode/docs](https://kud.io/projects/mcp-opencode/docs)**
