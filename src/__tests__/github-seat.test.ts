import { describe, it, expect, vi, beforeEach, afterAll } from "vitest"
import { mkdirSync, mkdtempSync, rmSync, writeSync } from "fs"
import { join } from "path"

const stateDir = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/mcp-opencode-seat-${process.pid}-${Date.now()}`
  process.env.MCP_OPENCODE_STATE_DIR = dir
  process.env.MCP_OPENCODE_MODEL_ALLOW = "github-copilot/*"
  process.env.MCP_OPENCODE_MODEL_BLOCK = ""
  process.env.MCP_OPENCODE_GITHUB_PROVIDER = "github-copilot"
  process.env.MCP_OPENCODE_GITHUB_ALLOW =
    "agent git push *,agent gh pr create *,agent gh pr ready --undo *,agent gh pr resubmit *"
  process.env.MCP_OPENCODE_GITHUB_DENY = "*--ready*"
  delete process.env.MCP_OPENCODE_MODEL
  delete process.env.MCP_OPENCODE_SANDBOX
  delete process.env.MCP_OPENCODE_SANDBOX_SETTINGS
  return dir
})

vi.mock("child_process", () => ({
  execFileSync: vi.fn(() => "fixture-token\n"),
  execSync: vi.fn(() => Buffer.from("")),
  spawn: vi.fn(),
}))

vi.mock("@opencode/client", () => ({
  OpenCode: { make: vi.fn() },
}))

vi.mock("@opencode/client/service", () => ({
  Service: { discover: vi.fn(), ensure: vi.fn() },
}))

import { execFileSync, spawn } from "child_process"
import {
  GITHUB_SEAT_DENY,
  githubSeat,
  hardenedInstance,
  instanceConfig,
  readRegistry,
  startInstance,
  type GitHubSeat,
} from "../index.js"

const mockExecFileSync = vi.mocked(execFileSync)
const mockSpawn = vi.mocked(spawn)

const PROVIDER = "github-copilot"
const ALLOW = [
  "agent git push *",
  "agent gh pr create *",
  "agent gh pr ready --undo *",
  "agent gh pr resubmit *",
]
const MODEL = "github-copilot/gpt-4.1"

const seatFor = (
  overrides: Parameters<typeof githubSeat>[0] = {},
): GitHubSeat | null =>
  githubSeat({
    provider: PROVIDER,
    allow: ALLOW,
    deny: ["*--ready*"],
    model: MODEL,
    modelAllow: ["github-copilot/*"],
    ...overrides,
  })

// opencode's own Wildcard.match (packages/core/src/util/wildcard.ts): the
// whole input, * spans anything, a trailing " *" also matches nothing.
const matches = (input: string, pattern: string) => {
  let escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  if (escaped.endsWith(" .*")) escaped = escaped.slice(0, -3) + "( .*)?"
  return new RegExp("^" + escaped + "$", "s").test(input)
}

type Config = ReturnType<typeof instanceConfig>

// One parsed command (opencode splits a compound command into one resource
// per simple command): the last matching rule after the agent's allow-all
// base, then the last matching policy, which can only take it away.
const decide = (config: Config, command: string) => {
  const rule =
    [{ action: "*", resource: "*", effect: "allow" }, ...config.permissions]
      .filter((r) => matches("shell", r.action))
      .findLast((r) => matches(command, r.resource))?.effect ?? "ask"
  const policy = config.policies.findLast((p) =>
    matches(`shell:${command}`, p.resource),
  )?.effect
  return policy === "deny" ? "deny" : rule
}

const ALLOWED = [
  "agent git push /work/api-gateway feat/retry-budget",
  "agent gh pr create acme/api-gateway feat/retry-budget main --title 'SHOP-1234 Retry budget' --body-file /tmp/body.md",
  "agent gh pr ready --undo acme/api-gateway 42",
  "agent gh pr resubmit acme/api-gateway 42",
  "agent gh pr resubmit acme/api-gateway 42 --no-notice",
]

const DENIED_ON_SEAT = [
  // force, every spelling
  "agent git push /work/api-gateway feat/retry-budget --force-with-lease",
  "agent git push /work/api-gateway feat/retry-budget --force",
  "agent git push --force /work/api-gateway feat/retry-budget",
  // merge, ready, submit, comments
  "agent gh pr merge acme/api-gateway 42 --go",
  "agent gh merge acme/api-gateway 42 --go",
  "agent gh pr submit acme/api-gateway 42 --go",
  "agent gh pr ready acme/api-gateway 42",
  "agent gh pr create acme/api-gateway feat/x main --title t --body-file /tmp/b.md --ready",
  "agent gh pr comment acme/api-gateway 42 --body-file /tmp/c.md",
  "agent gh pr reply acme/api-gateway 42 --body-file /tmp/c.md",
  // the verbs' old aliases have no allow of their own
  "agent gh pr-create acme/api-gateway feat/x main --title t --body-file /tmp/b.md",
  "agent gh pr-resubmit acme/api-gateway 42",
  // raw gh and raw git push, however wrapped
  "gh pr merge 42",
  "gh pr ready 42",
  "gh pr comment 42 --body hi",
  "gh api -X PUT repos/acme/api-gateway/pulls/42/merge",
  "env GH_TOKEN=x gh pr merge 42",
  "git push origin feat/retry-budget",
  "git push --force origin main",
  "git -C /work/api-gateway push origin feat/x",
  "GIT_SSH_COMMAND=ssh git push origin feat/x",
]

describe("githubSeat", () => {
  it("is the launcher's provider when every condition holds", () => {
    expect(seatFor()).toEqual({
      provider: PROVIDER,
      allow: ALLOW,
      deny: [...GITHUB_SEAT_DENY, "*--ready*"],
    })
  })

  it("reads the launcher's env by default", () => {
    expect(githubSeat()).toEqual(seatFor())
  })

  it("is no seat without a provider: the personal default", () => {
    expect(seatFor({ provider: "" })).toBeNull()
  })

  it("is no seat without any allowed command", () => {
    expect(seatFor({ allow: [] })).toBeNull()
  })

  it("is no seat when the pinned model is another provider's", () => {
    expect(seatFor({ model: "opencode/free-model" })).toBeNull()
    expect(seatFor({ model: "github-copilot-evil/gpt-4.1" })).toBeNull()
  })

  it("is no seat when the model allow list is open", () => {
    expect(seatFor({ modelAllow: [] })).toBeNull()
  })

  it("is no seat when the model allow list reaches another provider", () => {
    expect(
      seatFor({ modelAllow: ["github-copilot/*", "opencode/free-model"] }),
    ).toBeNull()
    expect(seatFor({ modelAllow: ["*"] })).toBeNull()
  })

  it("always denies force pushes after the launcher's allows", () => {
    expect(seatFor({ deny: [] })?.deny).toEqual(GITHUB_SEAT_DENY)
  })
})

describe.each([false, true])(
  "seat permissions (sandboxed: %s)",
  (sandboxed) => {
    const seat = instanceConfig(sandboxed, seatFor())
    const personal = instanceConfig(sandboxed, null)

    it.each(ALLOWED)("allows on the seat: %s", (command) => {
      expect(decide(seat, command)).toBe("allow")
    })

    it.each(DENIED_ON_SEAT)("denies on the seat: %s", (command) => {
      expect(decide(seat, command)).toBe("deny")
    })

    it.each([...ALLOWED, ...DENIED_ON_SEAT])(
      "denies on the personal default: %s",
      (command) => {
        expect(decide(personal, command)).toBe("deny")
      },
    )

    // A task session gets the rules without the policies, so the rules alone
  // must already decide.
  const rulesOnly = (config: Config): Config => ({ ...config, policies: [] })

  it.each(ALLOWED)("allows on the seat by its rules alone: %s", (command) => {
    expect(decide(rulesOnly(seat), command)).toBe("allow")
  })

  it.each(DENIED_ON_SEAT)(
    "denies on the seat by its rules alone: %s",
    (command) => {
      expect(decide(rulesOnly(seat), command)).toBe("deny")
    },
  )

  it("never asks", () => {
      expect(seat.permissions.map((r) => r.effect)).not.toContain("ask")
    })

    it("keeps the personal default's policies deny-only", () => {
      expect(personal.policies.every((p) => p.effect === "deny")).toBe(true)
    })
  },
)

describe("hardenedInstance with the seat", () => {
  it("passes gh's token and routes github.com pushes through gh", () => {
    const env = hardenedInstance(
      { PATH: "/usr/bin", GH_TOKEN: "inherited", GITHUB_TOKEN: "inherited" },
      { seat: seatFor(), githubToken: "fixture-token" },
    )
    expect(env.GH_TOKEN).toBe("fixture-token")
    expect(env.GITHUB_TOKEN).toBeUndefined()
    expect(env).toMatchObject({
      GIT_SSH_COMMAND: "false",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: "4",
      GIT_CONFIG_KEY_0: "credential.helper",
      GIT_CONFIG_VALUE_0: "",
      GIT_CONFIG_KEY_1: "credential.https://github.com.helper",
      GIT_CONFIG_VALUE_1: "!gh auth git-credential",
      GIT_CONFIG_KEY_2: "url.https://github.com/.insteadOf",
      GIT_CONFIG_VALUE_2: "git@github.com:",
    })
    expect(env.GH_CONFIG_DIR).toBe(join(stateDir, "gh-seat"))
  })

  it("passes no token without the seat, even when one is offered", () => {
    const env = hardenedInstance(
      { PATH: "/usr/bin", GH_TOKEN: "inherited" },
      { seat: null, githubToken: "fixture-token" },
    )
    expect(env.GH_TOKEN).toBeUndefined()
    expect(env.GIT_CONFIG_COUNT).toBe("1")
    expect(env.GIT_CONFIG_VALUE_0).toBe("")
  })
})

describe("startInstance on the seat", () => {
  const LIVE_PID = 4242

  beforeEach(() => {
    vi.clearAllMocks()
    mkdirSync(stateDir, { recursive: true })
    vi.spyOn(process, "kill").mockImplementation(
      (() => true) as typeof process.kill,
    )
    mockSpawn.mockImplementation(((
      _cmd: string,
      _args: string[],
      options: { stdio: [unknown, number, number] },
    ) => {
      writeSync(
        options.stdio[1],
        "server listening on http://127.0.0.1:53900\n",
      )
      return { pid: LIVE_PID, unref: vi.fn() }
    }) as unknown as typeof spawn)
  })

  afterAll(() => rmSync(stateDir, { recursive: true, force: true }))

  it("reads gh's token, hands it to the instance and records the seat", async () => {
    mockExecFileSync.mockReturnValue("fixture-token\n" as never)
    const directory = mkdtempSync(join(stateDir, "proj-"))

    await startInstance({ directory })

    expect(mockExecFileSync).toHaveBeenCalledWith(
      "gh",
      ["auth", "token", "--hostname", "github.com"],
      expect.anything(),
    )
    const [, , options] = mockSpawn.mock.calls[0] as unknown as [
      string,
      string[],
      { env: NodeJS.ProcessEnv },
    ]
    expect(options.env.GH_TOKEN).toBe("fixture-token")
    const config = JSON.parse(options.env.OPENCODE_CONFIG_CONTENT as string)
    expect(decide(config, ALLOWED[0])).toBe("allow")
    const registered = readRegistry().find((r) => r.directory === directory)
    expect(registered?.githubSeat).toEqual(seatFor())
    expect(JSON.stringify(registered)).not.toContain("fixture-token")
  })

  it("refuses to start when gh has no token, rather than start without one", async () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not logged in")
    })
    const directory = mkdtempSync(join(stateDir, "proj-"))

    const result = await startInstance({ directory })

    expect(result.content[0].text).toContain("gh auth token")
    expect(mockSpawn).not.toHaveBeenCalled()
  })
})
