#!/usr/bin/env bun

import fs from "node:fs"
import path from "node:path"

// List of internal packages that should be treated as internal modules
const INTERNAL_PACKAGE_LIST: string[] = [
  "schematic-symbols",
  // Add your internal packages here
  // Example: "@tscircuit/core",
  // Example: "@tscircuit/schematic",
]

export interface CheckOptions {
  package_type: "internal_lib" | "bundled_lib"
  peer_deps_should_be_asterisk: boolean
  additional_internal_modules?: string[]
  ignore_packages?: string[]
}

interface DependencyManifest {
  dependencies?: Record<string, unknown>
  peerDependencies?: Record<string, unknown>
}

// Default options
const defaultOptions: CheckOptions = {
  package_type: "internal_lib",
  peer_deps_should_be_asterisk: true,
  additional_internal_modules: [],
  ignore_packages: [],
}

/**
 * Checks if a package is considered an internal module
 */
export function isInternalModule(
  packageName: string,
  additionalModules: string[] = [],
): boolean {
  // Check if it's in the INTERNAL_PACKAGE_LIST
  if (INTERNAL_PACKAGE_LIST.includes(packageName)) {
    return true
  }

  // Check if it has the @tscircuit/ prefix
  if (packageName.startsWith("@tscircuit/")) {
    return true
  }

  // Check if it has "circuit" in the name
  if (packageName.toLowerCase().includes("circuit")) {
    return true
  }

  // Check if it's in the additional modules list
  if (additionalModules.includes(packageName)) {
    return true
  }

  return false
}

// Bun writes bun.lock as JSONC (trailing commas and optional comments).
function parseJsonc(content: string): any {
  let out = ""
  let inString = false
  let escaped = false

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]
    const next = content[i + 1]

    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
      out += ch
      continue
    }

    if (ch === "/" && next === "/") {
      i += 2
      while (i < content.length && content[i] !== "\n") i++
      if (i < content.length) out += "\n"
      continue
    }

    if (ch === "/" && next === "*") {
      i += 2
      while (
        i < content.length &&
        !(content[i] === "*" && content[i + 1] === "/")
      ) {
        i++
      }
      i++
      continue
    }

    if (ch === ",") {
      let j = i + 1
      while (j < content.length && /\s/.test(content[j]!)) j++
      if (content[j] === "}" || content[j] === "]") {
        continue
      }
    }

    out += ch
  }

  return JSON.parse(out)
}

function validateDependencyManifest(
  manifest: DependencyManifest,
  sourcePrefix: string,
  options: CheckOptions,
  result: { success: boolean; errors: string[] },
) {
  const { dependencies = {}, peerDependencies = {} } = manifest
  const depsLabel = sourcePrefix
    ? `${sourcePrefix} dependencies`
    : "dependencies"
  const peerDepsLabel = sourcePrefix
    ? `${sourcePrefix} peerDependencies`
    : "peerDependencies"

  if (options.package_type === "internal_lib") {
    for (const [dep] of Object.entries(dependencies)) {
      if (
        isInternalModule(dep, options.additional_internal_modules) &&
        !options.ignore_packages?.includes(dep)
      ) {
        result.success = false
        result.errors.push(
          `Internal module "${dep}" found in ${depsLabel}. It should be in peerDependencies or devDependencies.`,
        )
      }
    }

    if (options.peer_deps_should_be_asterisk) {
      for (const [dep, version] of Object.entries(peerDependencies)) {
        if (
          isInternalModule(dep, options.additional_internal_modules) &&
          version !== "*" &&
          !options.ignore_packages?.includes(dep)
        ) {
          result.success = false
          result.errors.push(
            `Internal module "${dep}" in ${peerDepsLabel} should use "*" as version.`,
          )
        }
      }
    }
  } else if (options.package_type === "bundled_lib") {
    for (const [dep] of Object.entries(dependencies)) {
      if (
        isInternalModule(dep, options.additional_internal_modules) &&
        !options.ignore_packages?.includes(dep)
      ) {
        result.success = false
        result.errors.push(
          `Internal module "${dep}" found in ${depsLabel}. Bundled libs cannot have internal dependencies.`,
        )
      }
    }

    for (const [dep] of Object.entries(peerDependencies)) {
      if (
        isInternalModule(dep, options.additional_internal_modules) &&
        !options.ignore_packages?.includes(dep)
      ) {
        result.success = false
        result.errors.push(
          `Internal module "${dep}" found in ${peerDepsLabel}. Bundled libs cannot have internal peer dependencies.`,
        )
      }
    }
  }
}

/**
 * Check package.json (and sibling bun.lock workspaces, if present) dependencies against the rules
 */
export function checkDependencies(
  packageJsonPath: string,
  options: CheckOptions = defaultOptions,
): { success: boolean; errors: string[] } {
  const result = { success: true, errors: [] as string[] }

  try {
    // Read package.json
    const packageJsonContent = fs.readFileSync(packageJsonPath, "utf-8")
    const packageJson = JSON.parse(packageJsonContent)

    validateDependencyManifest(packageJson, "", options, result)
  } catch (error: any) {
    result.success = false
    result.errors.push(
      `Error reading or parsing package.json: ${error.message}`,
    )
    return result
  }

  const bunLockPath = path.join(path.dirname(packageJsonPath), "bun.lock")
  if (fs.existsSync(bunLockPath)) {
    try {
      const bunLockContent = fs.readFileSync(bunLockPath, "utf-8")
      const bunLock = parseJsonc(bunLockContent)
      const workspaces = bunLock?.workspaces
      if (workspaces && typeof workspaces === "object") {
        for (const [workspaceKey, workspaceManifest] of Object.entries(
          workspaces,
        )) {
          if (!workspaceManifest || typeof workspaceManifest !== "object") {
            continue
          }
          const sourcePrefix = workspaceKey
            ? `bun.lock (${workspaceKey})`
            : "bun.lock"
          validateDependencyManifest(
            workspaceManifest as DependencyManifest,
            sourcePrefix,
            options,
            result,
          )
        }
      }
    } catch (error: any) {
      result.success = false
      result.errors.push(`Error reading or parsing bun.lock: ${error.message}`)
    }
  }

  return result
}

// Main function
async function main() {
  try {
    // Find the GitHub Action inputs if running as an action
    const packageType =
      process.env.INPUT_PACKAGE_TYPE || defaultOptions.package_type
    const peerDepsAsterisk =
      process.env.INPUT_PEER_DEPS_SHOULD_BE_ASTERISK === "true" ||
      defaultOptions.peer_deps_should_be_asterisk
    const additionalInternalModulesStr =
      process.env.INPUT_ADDITIONAL_INTERNAL_MODULES || ""
    const additionalInternalModules = additionalInternalModulesStr
      ? additionalInternalModulesStr.split(",").map((s) => s.trim())
      : []
    const ignorePackagesStr = process.env.INPUT_IGNORE_PACKAGES || ""
    const ignorePackages = ignorePackagesStr
      ? ignorePackagesStr.split(",").map((s) => s.trim())
      : []

    const options: CheckOptions = {
      package_type: packageType as "internal_lib" | "bundled_lib",
      peer_deps_should_be_asterisk: peerDepsAsterisk,
      additional_internal_modules: additionalInternalModules,
      ignore_packages: ignorePackages,
    }

    // Get the workspace directory
    const workspaceDir = process.env.GITHUB_WORKSPACE || process.cwd()
    const packageJsonPath = path.join(workspaceDir, "package.json")

    console.log(
      "Checking dependencies with options:",
      JSON.stringify(options, null, 2),
    )

    const result = checkDependencies(packageJsonPath, options)

    if (!result.success) {
      console.error("❌ Dependency check failed:")
      // biome-ignore lint/complexity/noForEach: <explanation>
      result.errors.forEach((error) => console.error(`  - ${error}`))
      process.exit(1)
    } else {
      console.log("✅ All dependency checks passed!")
    }
  } catch (error: any) {
    console.error("❌ An error occurred:", error.message)
    process.exit(1)
  }
}

if (import.meta.main) {
  main()
}
