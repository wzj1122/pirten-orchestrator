import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import initSqlJs from 'sql.js'

const require = createRequire(import.meta.url)

const DB_FILENAME = 'pirten-orchestrator.sqlite'
const SECRET_KEY_FILENAME = '.local-secret.key'
const SENTINEL_FILENAME = '.legacy-electron-migrated'
const COPY_DIRS = ['dsh-home', 'Partitions'] as const
const USER_DATA_TABLES = [
  'accounts',
  'supervisor_profiles',
  'runs',
  'tasks',
  'dsh_conversations'
] as const

export interface LegacyMigrationResult {
  migrated: boolean
  reason:
    | 'same-dir'
    | 'already-migrated'
    | 'no-legacy-db'
    | 'target-has-data'
    | 'legacy-empty'
    | 'migrated'
  copiedItems: string[]
}

function resolveSqlWasmPath(): string {
  const resolved = require.resolve('sql.js/dist/sql-wasm.wasm')
  if (resolved.includes('app.asar' + path.sep)) {
    const unpacked = resolved.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
    if (fs.existsSync(unpacked)) {
      return unpacked
    }
  }
  return resolved
}

export async function inspectDbHasUserData(dbFilePath: string): Promise<boolean> {
  if (!fs.existsSync(dbFilePath)) return false

  let db: Awaited<ReturnType<typeof initSqlJs>>['Database'] extends new (
    data?: ArrayLike<number>
  ) => infer T
    ? T
    : never
  try {
    const wasmPath = resolveSqlWasmPath()
    const SQL = await initSqlJs({
      locateFile: () => wasmPath
    })
    const raw = fs.readFileSync(dbFilePath)
    db = new SQL.Database(raw)
  } catch {
    return false
  }

  try {
    for (const table of USER_DATA_TABLES) {
      try {
        const stmt = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`)
        try {
          if (stmt.step()) {
            const row = stmt.getAsObject()
            if (Number(row.cnt ?? 0) > 0) return true
          }
        } finally {
          stmt.free()
        }
      } catch {
        // Table may not exist in older schemas
      }
    }

    try {
      const stmt = db.prepare(
        `SELECT value_json FROM settings WHERE key = 'onboardingCompleted' LIMIT 1`
      )
      try {
        if (stmt.step()) {
          const row = stmt.getAsObject()
          if (String(row.value_json ?? '').trim() === 'true') return true
        }
      } finally {
        stmt.free()
      }
    } catch {
      // settings table may not exist
    }

    return false
  } finally {
    try {
      db.close()
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Safely and non-destructively migrates userData from the legacy `<appData>/Electron`
 * directory (used before package.json name resolution changed userData path) into the
 * current `userDataDir` if the target has no user data yet.
 *
 * Never deletes or modifies anything inside `legacyDir`.
 */
export async function migrateLegacyElectronUserData(
  userDataDir: string,
  legacyDir: string
): Promise<LegacyMigrationResult> {
  if (path.resolve(userDataDir) === path.resolve(legacyDir)) {
    return { migrated: false, reason: 'same-dir', copiedItems: [] }
  }

  const sentinelPath = path.join(userDataDir, SENTINEL_FILENAME)
  if (fs.existsSync(sentinelPath)) {
    return { migrated: false, reason: 'already-migrated', copiedItems: [] }
  }

  const legacyDbPath = path.join(legacyDir, DB_FILENAME)
  if (!fs.existsSync(legacyDbPath)) {
    return { migrated: false, reason: 'no-legacy-db', copiedItems: [] }
  }

  const targetDbPath = path.join(userDataDir, DB_FILENAME)
  if (fs.existsSync(targetDbPath) && (await inspectDbHasUserData(targetDbPath))) {
    return { migrated: false, reason: 'target-has-data', copiedItems: [] }
  }

  if (!(await inspectDbHasUserData(legacyDbPath))) {
    return { migrated: false, reason: 'legacy-empty', copiedItems: [] }
  }

  const copiedItems: string[] = []
  fs.mkdirSync(userDataDir, { recursive: true })

  // Atomically copy SQLite database
  const tmpDbPath = `${targetDbPath}.migrating.tmp`
  fs.copyFileSync(legacyDbPath, tmpDbPath)
  fs.renameSync(tmpDbPath, targetDbPath)
  copiedItems.push(DB_FILENAME)

  // Copy local fallback secret key if present
  const legacyKeyPath = path.join(legacyDir, SECRET_KEY_FILENAME)
  if (fs.existsSync(legacyKeyPath)) {
    const targetKeyPath = path.join(userDataDir, SECRET_KEY_FILENAME)
    fs.copyFileSync(legacyKeyPath, targetKeyPath)
    try {
      fs.chmodSync(targetKeyPath, 0o600)
    } catch {
      // ignore chmod errors on Windows / filesystems that don't support POSIX modes
    }
    copiedItems.push(SECRET_KEY_FILENAME)
  }

  // Copy isolated runtime directories (dsh-home, workers, Partitions)
  for (const dirName of COPY_DIRS) {
    const src = path.join(legacyDir, dirName)
    if (fs.existsSync(src)) {
      const dst = path.join(userDataDir, dirName)
      fs.cpSync(src, dst, { recursive: true, force: true })
      copiedItems.push(dirName)
    }
  }

  fs.writeFileSync(
    sentinelPath,
    JSON.stringify(
      {
        migratedAt: new Date().toISOString(),
        from: legacyDir,
        copiedItems
      },
      null,
      2
    ),
    'utf8'
  )

  return { migrated: true, reason: 'migrated', copiedItems }
}
