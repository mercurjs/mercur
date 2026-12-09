import { readdirSync, readFileSync, statSync } from "fs"
import { basename, join } from "path"

const MODULES_DIR = join(__dirname, "..")
const EXPORTED_MIGRATION_CLASS_RE = /export\s+class\s+(Migration\w+)\s+extends\s+Migration\b/g

interface MigrationEntry {
  moduleName: string
  fileName: string
  filePath: string
  className: string
}

function collectCoreMigrations(): MigrationEntry[] {
  const entries: MigrationEntry[] = []

  for (const moduleName of readdirSync(MODULES_DIR)) {
    const migrationsDir = join(MODULES_DIR, moduleName, "migrations")
    let isDir = false
    try {
      isDir = statSync(migrationsDir).isDirectory()
    } catch {
      isDir = false
    }
    if (!isDir) {
      continue
    }

    for (const fileName of readdirSync(migrationsDir)) {
      if (!fileName.endsWith(".ts") || fileName.endsWith(".d.ts")) {
        continue
      }
      const filePath = join(migrationsDir, fileName)
      const source = readFileSync(filePath, "utf8")
      const matches = [...source.matchAll(EXPORTED_MIGRATION_CLASS_RE)]
      for (const match of matches) {
        entries.push({
          moduleName,
          fileName,
          filePath,
          className: match[1],
        })
      }
    }
  }

  return entries
}

describe("core module migrations", () => {
  const migrations = collectCoreMigrations()

  it("finds core module migrations", () => {
    expect(migrations.length).toBeGreaterThan(0)
  })

  it("assigns a unique class name to every core module migration", () => {
    const byName = new Map<string, string[]>()

    for (const entry of migrations) {
      const locations = byName.get(entry.className) ?? []
      locations.push(`${entry.moduleName}/${entry.fileName}`)
      byName.set(entry.className, locations)
    }

    const duplicates = [...byName.entries()]
      .filter(([, locations]) => locations.length > 1)
      .map(([className, locations]) => `${className}: ${locations.join(", ")}`)

    expect(duplicates).toEqual([])
  })

  it("matches each migration file name to its exported class name", () => {
    const mismatches = migrations
      .filter((entry) => basename(entry.fileName, ".ts") !== entry.className)
      .map((entry) => `${entry.moduleName}/${entry.fileName} exports ${entry.className}`)

    expect(mismatches).toEqual([])
  })

  it("gives module-suffixed names and idempotent up() SQL to disambiguated migrations", () => {
    const expectedDisambiguated = [
      { moduleName: "commission", className: "Migration20261021000000Commission" },
      { moduleName: "offer", className: "Migration20261021000000Offer" },
      { moduleName: "payout", className: "Migration20261021000000Payout" },
      { moduleName: "review", className: "Migration20261021000000Review" },
      { moduleName: "seller", className: "Migration20261021000000Seller" },
      { moduleName: "seller", className: "Migration20261021120000Seller" },
      { moduleName: "product-edit", className: "Migration20261103120000ProductEdit" },
    ]

    for (const expected of expectedDisambiguated) {
      const entry = migrations.find(
        (m) => m.moduleName === expected.moduleName && m.className === expected.className
      )
      expect(entry).toBeDefined()

      const source = readFileSync(entry!.filePath, "utf8")
      const upMatch = source.match(/async\s+up\(\)[\s\S]*?(?=override\s+async\s+down|async\s+down)/)
      expect(upMatch).not.toBeNull()
      expect(upMatch![0]).toContain("IF NOT EXISTS")
    }
  })
})
