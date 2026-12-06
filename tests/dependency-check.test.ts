import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { checkDependencies } from "../dependency-check.ts"

const tempDirs: string[] = []

function createWorkspace(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dependency-check-test-"))
  tempDirs.push(dir)
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content, "utf-8")
  }
  return path.join(dir, "package.json")
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe("checkDependencies bun.lock validation (#2)", () => {
  test("fails when bun.lock root workspace has non-asterisk internal peerDependency", () => {
    const pkgPath = createWorkspace({
      "package.json": JSON.stringify({
        name: "@tscircuit/core",
        peerDependencies: {
          "@tscircuit/props": "*",
        },
      }),
      "bun.lock": `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "@tscircuit/core",
      "peerDependencies": {
        "@tscircuit/footprinter": "*",
        "@tscircuit/props": "^0.0.183",
      },
    },
  },
}
`,
    })

    const result = checkDependencies(pkgPath)
    expect(result.success).toBe(false)
    expect(
      result.errors.some(
        (e) => e.includes("@tscircuit/props") && e.includes("bun.lock"),
      ),
    ).toBe(true)
  })

  test("passes when bun.lock root workspace uses asterisk for internal peerDependencies", () => {
    const pkgPath = createWorkspace({
      "package.json": JSON.stringify({
        name: "@tscircuit/core",
        peerDependencies: {
          "@tscircuit/props": "*",
        },
      }),
      "bun.lock": `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "@tscircuit/core",
      "peerDependencies": {
        "@tscircuit/props": "*",
        "typescript": "^5.0.0",
      },
    },
  },
}
`,
    })

    const result = checkDependencies(pkgPath)
    expect(result.success).toBe(true)
    expect(result.errors).toEqual([])
  })

  test("fails when bun.lock workspace places internal module in dependencies for internal_lib", () => {
    const pkgPath = createWorkspace({
      "package.json": JSON.stringify({
        name: "@tscircuit/example",
      }),
      "bun.lock": `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "@tscircuit/example",
      "dependencies": {
        "schematic-symbols": "^0.0.1",
      },
    },
  },
}
`,
    })

    const result = checkDependencies(pkgPath)
    expect(result.success).toBe(false)
    expect(
      result.errors.some(
        (e) => e.includes("schematic-symbols") && e.includes("bun.lock"),
      ),
    ).toBe(true)
  })

  test("checks bundled_lib rules and sub-workspaces in bun.lock", () => {
    const pkgPath = createWorkspace({
      "package.json": JSON.stringify({
        name: "my-bundled-app",
      }),
      "bun.lock": `{
  "lockfileVersion": 1,
  "workspaces": {
    "packages/sub": {
      "name": "sub",
      "peerDependencies": {
        "@tscircuit/core": "*",
      },
    },
  },
}
`,
    })

    const result = checkDependencies(pkgPath, {
      package_type: "bundled_lib",
      peer_deps_should_be_asterisk: true,
    })
    expect(result.success).toBe(false)
    expect(
      result.errors.some(
        (e) =>
          e.includes("@tscircuit/core") &&
          e.includes("bun.lock (packages/sub)"),
      ),
    ).toBe(true)
  })

  test("respects ignore_packages and peer_deps_should_be_asterisk=false on bun.lock", () => {
    const pkgPath = createWorkspace({
      "package.json": JSON.stringify({
        name: "@tscircuit/core",
      }),
      "bun.lock": `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "peerDependencies": {
        "@tscircuit/props": "^0.0.183",
      },
    },
  },
}
`,
    })

    expect(
      checkDependencies(pkgPath, {
        package_type: "internal_lib",
        peer_deps_should_be_asterisk: false,
      }).success,
    ).toBe(true)

    expect(
      checkDependencies(pkgPath, {
        package_type: "internal_lib",
        peer_deps_should_be_asterisk: true,
        ignore_packages: ["@tscircuit/props"],
      }).success,
    ).toBe(true)
  })

  test("still validates package.json normally when bun.lock is absent", () => {
    const pkgPath = createWorkspace({
      "package.json": JSON.stringify({
        name: "@tscircuit/core",
        peerDependencies: {
          "@tscircuit/props": "^0.0.183",
        },
      }),
    })

    const result = checkDependencies(pkgPath)
    expect(result.success).toBe(false)
    expect(result.errors).toEqual([
      'Internal module "@tscircuit/props" in peerDependencies should use "*" as version.',
    ])
  })
})
