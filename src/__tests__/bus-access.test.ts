import { describe, it, expect, vi } from "vitest"

vi.hoisted(() => {
  process.env.MCP_OPENCODE_STATE_DIR = `${process.env.TMPDIR ?? "/tmp"}/mcp-opencode-bus-${process.pid}-${Date.now()}`
  process.env.MCP_OPENCODE_MODEL_ALLOW = "github-copilot/*"
  delete process.env.MCP_OPENCODE_TOOL_DENY
  delete process.env.MCP_OPENCODE_SANDBOX_UNIX_SOCKETS
})

vi.mock("child_process", () => ({
  execFileSync: vi.fn(() => ""),
  execSync: vi.fn(() => Buffer.from("")),
  spawn: vi.fn(),
}))

vi.mock("@opencode/client", () => ({
  OpenCode: { make: vi.fn() },
}))

vi.mock("@opencode/client/service", () => ({
  Service: { discover: vi.fn(), ensure: vi.fn() },
}))

import { instanceConfig, toolDenyRules } from "../index.js"
import { buildSrtSettings, parseUnixSockets } from "../sandbox.js"

type Config = ReturnType<typeof instanceConfig>

// opencode wildcards: `*` spans any characters, the whole value must match.
const matches = (pattern: string, value: string) =>
  new RegExp(
    "^" +
      pattern
        .split("*")
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*") +
      "$",
  ).test(value)

// Last matching rule wins; then the policies, last match wins again. A tool
// no rule names keeps opencode's own default, reported here as "default".
const decide = (config: Config, tool: string) => {
  let effect = "default"
  for (const r of config.permissions) {
    if (matches(r.action, tool)) effect = r.effect
  }
  for (const p of config.policies) {
    if (matches(p.resource, `${tool}:*`)) effect = p.effect
  }
  return effect
}

const BUS_WRITES = [
  "bus_post",
  "bus_open_thread",
  "bus_close_thread",
  "bus_wait",
]
const BUS_READS = ["bus_inbox", "bus_thread", "bus_peers", "bus_mark_read"]

describe("MCP_OPENCODE_TOOL_DENY", () => {
  it("adds nothing when unset", () => {
    expect(toolDenyRules()).toEqual([])
    const config = instanceConfig(true, null)
    for (const tool of [...BUS_WRITES, ...BUS_READS]) {
      expect(decide(config, tool)).toBe("default")
    }
  })

  describe.each([false, true])("sandboxed: %s", (sandboxed) => {
    const config = instanceConfig(sandboxed, null, BUS_WRITES)

    it.each(BUS_WRITES)("denies the listed tool %s", (tool) => {
      expect(decide(config, tool)).toBe("deny")
    })

    it.each(BUS_READS)("leaves the unlisted tool %s alone", (tool) => {
      expect(decide(config, tool)).toBe("default")
    })

    it("repeats each deny as a policy, so a repository config cannot reopen it", () => {
      for (const tool of BUS_WRITES) {
        expect(config.policies).toContainEqual({
          action: "tool.use",
          resource: `${tool}:*`,
          effect: "deny",
        })
      }
    })

    it("writes no ask, which would hang a headless session", () => {
      const effects = [...config.permissions, ...config.policies].map(
        (r) => r.effect,
      )
      expect(effects).not.toContain("ask")
    })
  })

  it("a wildcard denies every tool of the server", () => {
    const config = instanceConfig(true, null, ["bus_*"])
    for (const tool of [...BUS_WRITES, ...BUS_READS]) {
      expect(decide(config, tool)).toBe("deny")
    }
    expect(decide(config, "other_tool")).toBe("default")
  })

  it("comes after the shell rules, so it never reopens a shell deny", () => {
    const config = instanceConfig(true, null, BUS_WRITES)
    const last = config.permissions.slice(-BUS_WRITES.length)
    expect(last.map((r) => r.action)).toEqual(BUS_WRITES)
  })
})

describe("MCP_OPENCODE_SANDBOX_UNIX_SOCKETS", () => {
  const base = { directory: "/work/repo" }

  it("keeps every Unix socket blocked when unset", () => {
    expect(parseUnixSockets(undefined)).toEqual([])
    expect(buildSrtSettings(base).network).not.toHaveProperty(
      "allowUnixSockets",
    )
  })

  it("allows exactly the listed sockets, ~ expanded", () => {
    const sockets = parseUnixSockets(
      "~/.local/state/bus/bus.sock, /var/run/other.sock",
      "/Users/me",
    )
    expect(sockets).toEqual([
      "/Users/me/.local/state/bus/bus.sock",
      "/var/run/other.sock",
    ])
    expect(
      buildSrtSettings({ ...base, unixSockets: sockets }).network
        .allowUnixSockets,
    ).toEqual(sockets)
  })

  it("drops relative paths and duplicates rather than widening the allowance", () => {
    expect(
      parseUnixSockets("bus.sock,~/a.sock,~/a.sock,,./b.sock", "/Users/me"),
    ).toEqual(["/Users/me/a.sock"])
  })

  it("never turns on allowAllUnixSockets", () => {
    const settings = buildSrtSettings({ ...base, unixSockets: ["/x.sock"] })
    expect(settings.network).not.toHaveProperty("allowAllUnixSockets")
  })
})
