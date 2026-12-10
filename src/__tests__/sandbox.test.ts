import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  afterAll,
  type MockInstance,
} from "vitest"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "fs"
import { dirname, join } from "path"

const stateDir = vi.hoisted(() => {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/mcp-opencode-sandbox-test-${process.pid}-${Date.now()}`
  process.env.MCP_OPENCODE_STATE_DIR = dir
  process.env.MCP_OPENCODE_MODEL_ALLOW = "github-copilot/*"
  process.env.MCP_OPENCODE_MODEL_BLOCK = ""
  process.env.MCP_OPENCODE_INSTANCE_TTL = "60"
  delete process.env.MCP_OPENCODE_MODEL
  delete process.env.MCP_OPENCODE_SANDBOX
  delete process.env.MCP_OPENCODE_SANDBOX_SETTINGS
  return dir
})

vi.mock("child_process", () => ({
  execSync: vi.fn(() => Buffer.from("")),
  spawn: vi.fn(),
}))

vi.mock("@opencode/client", () => ({
  OpenCode: { make: vi.fn() },
}))

vi.mock("@opencode/client/service", () => ({
  Service: { discover: vi.fn(), ensure: vi.fn() },
}))

import { execSync, spawn } from "child_process"
import { OpenCode } from "@opencode/client"
import {
  HEADLESS_PERMISSION_RULESET,
  hardenedInstance,
  listInstances,
  readRegistry,
  startInstance,
  stopInstance,
  task,
  type InstanceRecord,
} from "../index.js"
import {
  buildSrtSettings,
  filterExistingPaths,
  isSrtAvailable,
  resolveGitDirs,
  resolveOpencodeDirs,
  resolveSandbox,
  sandboxShellDenyRules,
  sandboxTmpEnvArgs,
  SRT_DENY_READ,
  SRT_NETWORK_ALLOWED_DOMAINS,
} from "../sandbox.js"
import { makeClient } from "./fake-client.js"

const mockExecSync = vi.mocked(execSync)
const mockSpawn = vi.mocked(spawn)
const mockMakeClient = vi.mocked(OpenCode.make)
const registryPath = join(stateDir, "instances.json")

const LIVE_PID = 4242
const DEAD_PID = 4343

const row = (overrides: Partial<InstanceRecord> = {}): InstanceRecord => ({
  runtime: "opencode",
  pid: LIVE_PID,
  port: 51000,
  directory: "/tmp/project",
  startedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
  mcpPid: 1,
  sessions: [],
  ...overrides,
})

const useClient = (client: ReturnType<typeof makeClient>) =>
  mockMakeClient.mockReturnValue(client as never)

const seedRegistry = (rows: InstanceRecord[]) => {
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(registryPath, JSON.stringify(rows))
}

let killSpy: MockInstance<typeof process.kill>
const savedPath = process.env.PATH

// A bin dir containing an executable `srt`, prepended to PATH.
const binWithSrt = () => {
  const bin = mkdtempSync(join(stateDir, "bin-"))
  const srt = join(bin, "srt")
  writeFileSync(srt, '#!/bin/sh\nexec opencode "$@"\n')
  chmodSync(srt, 0o755)
  process.env.PATH = `${bin}${process.platform === "win32" ? ";" : ":"}${savedPath}`
  return bin
}

const binWithoutSrt = () => {
  const bin = mkdtempSync(join(stateDir, "empty-bin-"))
  process.env.PATH = bin
}

beforeEach(() => {
  vi.clearAllMocks()
  seedRegistry([])
  delete process.env.MCP_OPENCODE_SANDBOX
  delete process.env.MCP_OPENCODE_SANDBOX_SETTINGS
  process.env.PATH = savedPath
  useClient(makeClient())
  mockExecSync.mockReturnValue(Buffer.from("opencode serve"))
  killSpy = vi.spyOn(process, "kill").mockImplementation(((
    pid: number,
    signal?: string | number,
  ) => {
    if (signal === 0 && Math.abs(pid) === DEAD_PID) {
      const error = new Error("ESRCH") as NodeJS.ErrnoException
      error.code = "ESRCH"
      throw error
    }
    return true
  }) as typeof process.kill)
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("connection refused")
    }),
  )
})

afterAll(() => rmSync(stateDir, { recursive: true, force: true }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  process.env.PATH = savedPath
  killSpy.mockRestore()
})

const spawnThatPrints = (output: string) =>
  mockSpawn.mockImplementation(((
    _cmd: string,
    _args: string[],
    options: { stdio: [unknown, number, number] },
  ) => {
    if (output) writeSync(options.stdio[1], output)
    return { pid: LIVE_PID, unref: vi.fn() }
  }) as unknown as typeof spawn)

describe("resolveSandbox", () => {
  it("is off when the env is unset or blank", () => {
    expect(resolveSandbox({})).toBeNull()
    expect(resolveSandbox({ MCP_OPENCODE_SANDBOX: "" })).toBeNull()
    expect(resolveSandbox({ MCP_OPENCODE_SANDBOX: "  " })).toBeNull()
  })

  it("resolves srt without an override", () => {
    expect(resolveSandbox({ MCP_OPENCODE_SANDBOX: "srt" })).toEqual({
      kind: "srt",
      settingsOverride: null,
    })
  })

  it("rejects any other non-empty value with the supported list", () => {
    expect(() => resolveSandbox({ MCP_OPENCODE_SANDBOX: "docker" })).toThrow(
      /Unsupported sandbox "docker".*Supported values: srt/s,
    )
  })

  it("accepts an override file that exists", () => {
    const override = join(stateDir, "custom.json")
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(override, "{}")
    expect(
      resolveSandbox({
        MCP_OPENCODE_SANDBOX: "srt",
        MCP_OPENCODE_SANDBOX_SETTINGS: override,
      }),
    ).toEqual({ kind: "srt", settingsOverride: override })
  })

  it("rejects an override file that does not exist", () => {
    expect(() =>
      resolveSandbox({
        MCP_OPENCODE_SANDBOX: "srt",
        MCP_OPENCODE_SANDBOX_SETTINGS: "/no/such/file.json",
      }),
    ).toThrow(/does not exist/)
  })
})

describe("resolveGitDirs", () => {
  it("resolves a worktree's git dir and common dir separately", () => {
    const run = (dir: string, flag: string) =>
      flag === "--git-common-dir" ? "/repo/.git" : ".git/worktrees/wt"
    expect(resolveGitDirs("/repo/wt", run)).toEqual([
      "/repo/.git",
      "/repo/wt/.git/worktrees/wt",
    ])
  })

  it("dedupes when both resolve to the same dir", () => {
    const run = () => "/repo/.git"
    expect(resolveGitDirs("/repo", run)).toEqual(["/repo/.git"])
  })

  it("returns [] silently outside a git repo", () => {
    const run = () => {
      throw new Error("not a git repository")
    }
    expect(resolveGitDirs("/tmp/not-a-repo", run)).toEqual([])
  })
})

describe("buildSrtSettings", () => {
  it("allows writes to the directory, git dirs, opencode dirs and tmp", () => {
    const settings = buildSrtSettings({
      directory: "/repo/wt",
      gitDirs: ["/repo/.git", "/repo/wt/.git/worktrees/wt"],
      opencode: {
        data: "/home/u/.local/share/opencode",
        config: "/home/u/.config/opencode",
        cache: "/home/u/.cache/opencode",
        state: "/home/u/.local/state/opencode",
      },
      tmpdirs: ["/tmp"],
    })
    expect(settings.filesystem.allowWrite).toEqual([
      "/repo/wt",
      "/repo/.git",
      "/repo/wt/.git/worktrees/wt",
      "/home/u/.local/share/opencode",
      "/home/u/.config/opencode",
      "/home/u/.cache/opencode",
      "/home/u/.local/state/opencode",
      "/tmp",
    ])
    expect(settings.filesystem.allowRead).toEqual([])
    expect(settings.filesystem.denyWrite).toEqual([])
    expect(settings.network.allowLocalBinding).toBe(true)
  })

  it("allows the provider and loopback domains", () => {
    const settings = buildSrtSettings({ directory: "/repo" })
    expect(settings.network.allowedDomains).toEqual(SRT_NETWORK_ALLOWED_DOMAINS)
    expect(settings.network.allowedDomains).toEqual(
      expect.arrayContaining([
        "opencode.ai",
        "*.opencode.ai",
        "models.dev",
        "api.githubcopilot.com",
        "openrouter.ai",
        "github.com",
        "api.github.com",
        "registry.npmjs.org",
        "localhost",
        "127.0.0.1",
      ]),
    )
    expect(settings.network.deniedDomains).toEqual([])
  })

  it("allows the Copilot Enterprise API host and nothing broader", () => {
    const settings = buildSrtSettings({ directory: "/repo" })
    expect(settings.network.allowedDomains).toContain(
      "api.enterprise.githubcopilot.com",
    )
    expect(settings.network.allowedDomains).not.toContain("*.githubcopilot.com")
    expect(settings.network.allowedDomains).not.toContain(
      "api.business.githubcopilot.com",
    )
    expect(settings.network.allowedDomains).not.toContain("example.com")
  })

  it("denies reads of credential paths but keeps opencode config readable", () => {
    const settings = buildSrtSettings({ directory: "/repo" })
    expect(settings.filesystem.denyRead.slice(0, SRT_DENY_READ.length)).toEqual(
      SRT_DENY_READ,
    )
    expect(settings.filesystem.denyRead).toEqual(
      expect.arrayContaining([
        "~/.ssh",
        "~/.aws",
        "~/.config/gh",
        "~/.gnupg",
        "**/.env",
        "**/.env.*",
        "~/Library/Keychains",
        "~/.kube",
      ]),
    )
    // auth.json lives under the data dir: no denyRead entry may cover it.
    for (const denied of settings.filesystem.denyRead)
      expect(denied).not.toMatch(/local.share.opencode|share\/opencode/)
  })
})

describe("resolveOpencodeDirs", () => {
  it("honours XDG_* env vars", () => {
    expect(
      resolveOpencodeDirs({
        XDG_DATA_HOME: "/x/data",
        XDG_CONFIG_HOME: "/x/config",
        XDG_CACHE_HOME: "/x/cache",
        XDG_STATE_HOME: "/x/state",
      }),
    ).toEqual({
      data: "/x/data/opencode",
      config: "/x/config/opencode",
      cache: "/x/cache/opencode",
      state: "/x/state/opencode",
    })
  })

  it("falls back to ~/.local/share, ~/.config, ~/.cache, ~/.local/state", () => {
    expect(resolveOpencodeDirs({}, "/home/u")).toEqual({
      data: "/home/u/.local/share/opencode",
      config: "/home/u/.config/opencode",
      cache: "/home/u/.cache/opencode",
      state: "/home/u/.local/state/opencode",
    })
  })
})

describe("filterExistingPaths", () => {
  it("drops paths that do not exist", () => {
    expect(
      filterExistingPaths(["/exists", "/missing"], (p) => p === "/exists"),
    ).toEqual(["/exists"])
  })
})

describe("isSrtAvailable", () => {
  it("finds srt on PATH and misses it in an empty dir", () => {
    const bin = mkdtempSync(join(stateDir, "probe-"))
    const srt = join(bin, "srt")
    writeFileSync(srt, "#!/bin/sh\n")
    chmodSync(srt, 0o755)
    expect(isSrtAvailable(bin)).toBe(true)
    expect(isSrtAvailable(mkdtempSync(join(stateDir, "probe-empty-")))).toBe(
      false,
    )
    expect(isSrtAvailable("")).toBe(false)
  })
})

describe("sandboxed permission config", () => {
  it("extends the base ruleset with deny-only extras, still no ask", () => {
    const env = hardenedInstance({ PATH: "/usr/bin" }, { sandboxed: true })
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT as string)
    expect(config.model).toBe("github-copilot/gpt-4.1")
    expect(config.agents.title.model).toBe("github-copilot/gpt-4.1")
    // The base ruleset comes first, unchanged…
    expect(
      config.permissions.slice(0, HEADLESS_PERMISSION_RULESET.length),
    ).toEqual(HEADLESS_PERMISSION_RULESET)
    // …and the sandbox extras follow as shell denies, never ask.
    expect(
      config.permissions.slice(HEADLESS_PERMISSION_RULESET.length),
    ).toEqual(sandboxShellDenyRules())
    expect(
      config.permissions.map((r: { effect: string }) => r.effect),
    ).not.toContain("ask")
    for (const pattern of ["rm -rf*", "sudo *", "curl *|*", "wget *|*"])
      expect(config.policies).toContainEqual({
        action: "tool.use",
        resource: `shell:${pattern}`,
        effect: "deny",
      })
  })

  it("adds nothing to the unsandboxed config", () => {
    const env = hardenedInstance({ PATH: "/usr/bin" })
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT as string)
    expect(config.permissions).toEqual(HEADLESS_PERMISSION_RULESET)
    expect(config.policies).not.toContainEqual(
      expect.objectContaining({ resource: "shell:sudo *" }),
    )
  })

  it("exposes the extras as session ruleset entries", () => {
    expect(sandboxShellDenyRules()).toEqual([
      { action: "shell", resource: "rm -rf*", effect: "deny" },
      { action: "shell", resource: "sudo *", effect: "deny" },
      { action: "shell", resource: "curl *|*", effect: "deny" },
      { action: "shell", resource: "wget *|*", effect: "deny" },
    ])
  })
})

describe("startInstance sandbox wiring", () => {
  it("spawns opencode directly with sandbox: null when unset", async () => {
    spawnThatPrints("server listening on http://127.0.0.1:53817\n")
    const directory = mkdtempSync(join(stateDir, "proj-"))

    const before = readdirSync(stateDir).filter((f) => f.startsWith("sandbox-"))
    await startInstance({ directory })

    const [cmd, args] = mockSpawn.mock.calls[0] as unknown as [string, string[]]
    expect(cmd).toBe("opencode")
    expect(args).toEqual(["serve", "--port", "0", "--hostname", "127.0.0.1"])
    expect(readRegistry()).toEqual([
      expect.objectContaining({ port: 53817, sandbox: null }),
    ])
    expect(
      readdirSync(stateDir).filter((f) => f.startsWith("sandbox-")),
    ).toEqual(before)
  })

  it("wraps opencode in srt with a generated settings file", async () => {
    binWithSrt()
    process.env.MCP_OPENCODE_SANDBOX = "srt"
    spawnThatPrints("server listening on http://127.0.0.1:53817\n")
    const directory = mkdtempSync(join(stateDir, "proj-"))

    await startInstance({ directory })

    const [cmd, args, options] = mockSpawn.mock.calls[0] as unknown as [
      string,
      string[],
      { env: NodeJS.ProcessEnv },
    ]
    expect(cmd).toBe("srt")
    expect(args[0]).toBe("--settings")
    expect(args[1]).toMatch(/sandbox-.*\/srt-settings\.json$/)
    // `--` stops srt reading the wrapped command's flags (`-s` is srt's --settings)
    const tmpDir = join(
      dirname(args[1]),
      "tmp",
    )
    expect(args.slice(2)).toEqual([
      "--",
      "env",
      `TMPDIR=${tmpDir}`,
      `TMPPREFIX=${tmpDir}/zsh`,
      "opencode",
      "serve",
      "--port",
      "0",
      "--hostname",
      "127.0.0.1",
    ])
    const settings = JSON.parse(readFileSync(args[1], "utf8"))
    expect(settings.filesystem.allowWrite).toContain(realpathSync(directory))
    expect(settings.filesystem.allowWrite).toContain(tmpDir)
    expect(statSync(tmpDir).mode & 0o777).toBe(0o700)
    expect(settings.network.allowLocalBinding).toBe(true)
    expect(settings.network.allowedDomains).toContain("opencode.ai")
    const config = JSON.parse(options.env.OPENCODE_CONFIG_CONTENT as string)
    expect(config.permissions).toContainEqual({
      action: "shell",
      resource: "rm -rf*",
      effect: "deny",
    })
    expect(config.policies).toContainEqual({
      action: "tool.use",
      resource: "shell:sudo *",
      effect: "deny",
    })
    const rows = readRegistry()
    expect(rows).toEqual([
      expect.objectContaining({ port: 53817, sandbox: "srt" }),
    ])
    expect(rows[0].sandboxSettingsDir).toBeDefined()
    expect(existsSync(rows[0].sandboxSettingsDir as string)).toBe(true)

    await stopInstance({ port: 53817 })
    expect(existsSync(tmpDir)).toBe(false)
    expect(existsSync(rows[0].sandboxSettingsDir as string)).toBe(false)
  })

  it("uses the override file as is, writing only the per-instance tmp dir", async () => {
    binWithSrt()
    const override = join(stateDir, "custom-srt.json")
    writeFileSync(override, JSON.stringify({ network: {}, filesystem: {} }))
    process.env.MCP_OPENCODE_SANDBOX = "srt"
    process.env.MCP_OPENCODE_SANDBOX_SETTINGS = override
    spawnThatPrints("server listening on http://127.0.0.1:53817\n")
    const directory = mkdtempSync(join(stateDir, "proj-"))

    await startInstance({ directory })

    const [cmd, args] = mockSpawn.mock.calls[0] as unknown as [string, string[]]
    expect(cmd).toBe("srt")
    expect(args.slice(0, 2)).toEqual(["--settings", override])
    const dir = readRegistry()[0].sandboxSettingsDir as string
    expect(readRegistry()[0]).toMatchObject({ sandbox: "srt" })
    expect(readdirSync(dir)).toEqual(["tmp"])
    expect(args[3]).toBe("env")
    expect(args[4]).toBe(`TMPDIR=${join(dir, "tmp")}`)
  })

  it("fails without spawning when srt is missing, never unsandboxed", async () => {
    binWithoutSrt()
    process.env.MCP_OPENCODE_SANDBOX = "srt"
    const directory = mkdtempSync(join(stateDir, "proj-"))

    const result = await startInstance({ directory })

    expect(result.content[0].text).toContain("not on PATH")
    expect(result.content[0].text).toContain(
      "npm i -g @anthropic-ai/sandbox-runtime",
    )
    expect(result.content[0].text).toContain("Refusing to start")
    expect(mockSpawn).not.toHaveBeenCalled()
    expect(readRegistry()).toEqual([])
  })

  it("fails without spawning on an unsupported sandbox value", async () => {
    binWithSrt()
    process.env.MCP_OPENCODE_SANDBOX = "docker"
    const directory = mkdtempSync(join(stateDir, "proj-"))

    const result = await startInstance({ directory })

    expect(result.content[0].text).toContain('Unsupported sandbox "docker"')
    expect(result.content[0].text).toContain("Supported values: srt")
    expect(mockSpawn).not.toHaveBeenCalled()
    expect(readRegistry()).toEqual([])
  })

  it("fails without spawning when the override file is missing", async () => {
    binWithSrt()
    process.env.MCP_OPENCODE_SANDBOX = "srt"
    process.env.MCP_OPENCODE_SANDBOX_SETTINGS = join(stateDir, "no-such.json")
    const directory = mkdtempSync(join(stateDir, "proj-"))

    const result = await startInstance({ directory })

    expect(result.content[0].text).toContain("does not exist")
    expect(mockSpawn).not.toHaveBeenCalled()
    expect(readRegistry()).toEqual([])
  })
})

describe("sandbox lifecycle", () => {
  it("task uses the extended ruleset on a sandboxed instance", async () => {
    seedRegistry([row({ sandbox: "srt" })])
    const client = makeClient()
    useClient(client)

    await task({ port: 51000, prompt: "add a file" })

    expect(client.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        location: { directory: "/tmp/project" },
        permissions: [
          ...HEADLESS_PERMISSION_RULESET,
          ...sandboxShellDenyRules(),
        ],
      }),
    )
  })

  it("stop_instance removes the per-instance settings dir", async () => {
    const sandboxSettingsDir = mkdtempSync(join(stateDir, "sandbox-"))
    writeFileSync(join(sandboxSettingsDir, "srt-settings.json"), "{}")
    seedRegistry([row({ sandbox: "srt", sandboxSettingsDir })])
    useClient(makeClient())

    const result = JSON.parse(
      (await stopInstance({ port: 51000 })).content[0].text,
    )

    expect(result.stopped).toBe(true)
    expect(existsSync(sandboxSettingsDir)).toBe(false)
    expect(readRegistry()).toEqual([])
  })

  it("list_instances reports sandbox: srt, and null for legacy rows", async () => {
    seedRegistry([row({ port: 51001, sandbox: "srt" }), row({ port: 51002 })])
    // Live sessions updated now, so the reaper keeps both instances.
    useClient(
      makeClient({
        session: {
          list: vi.fn().mockResolvedValue({
            data: [{ id: "s", title: "t", time: { updated: Date.now() } }],
          }),
        },
      }),
    )

    const rows = JSON.parse((await listInstances()).content[0].text)

    expect(rows.find((r: { port: number }) => r.port === 51001).sandbox).toBe(
      "srt",
    )
    expect(rows.find((r: { port: number }) => r.port === 51002).sandbox).toBe(
      null,
    )
  })
})

describe("service credentials", () => {
  it("denies reads of the background service's password files", () => {
    const opencode = resolveOpencodeDirs({}, "/home/u")
    const settings = buildSrtSettings({ directory: "/proj", opencode })
    expect(settings.filesystem.denyRead).toEqual(
      expect.arrayContaining([
        "/home/u/.config/opencode/service.json",
        "/home/u/.local/state/opencode/service.json",
      ]),
    )
    // The rest of opencode's dirs stay usable.
    expect(settings.filesystem.allowWrite).toContain(opencode.state)
  })
})

describe.skipIf(!isSrtAvailable() || process.env.CI)("srt smoke", () => {
  it("lets zsh create here-doc temp files under the per-instance tmp", () => {
    const real = vi.importActual<typeof import("child_process")>("child_process")
    return real.then(({ spawnSync }) => {
      const dir = mkdtempSync(join(stateDir, "smoke-"))
      const tmp = join(dir, "tmp")
      mkdirSync(tmp, { mode: 0o700 })
      const settings = join(dir, "s.json")
      writeFileSync(
        settings,
        JSON.stringify(
          buildSrtSettings({ directory: dir, tmpdirs: [tmp] }),
        ),
      )
      const out = spawnSync(
        "srt",
        [
          "--settings",
          settings,
          "--",
          ...sandboxTmpEnvArgs(tmp),
          "zsh",
          "-c",
          "cat <<EOF\nx\nEOF",
        ],
        { encoding: "utf8" },
      )
      expect(out.stderr).not.toMatch(/here document/)
      expect(out.stdout.trim()).toBe("x")
    })
  })
})
