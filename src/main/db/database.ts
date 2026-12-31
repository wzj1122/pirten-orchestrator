import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import initSqlJs, { type Database } from 'sql.js'

const require = createRequire(import.meta.url)

function resolveSqlWasmPath(): string {
  const resolved = require.resolve('sql.js/dist/sql-wasm.wasm')
  // In packaged Electron, asarUnpack places the wasm file under app.asar.unpacked
  if (resolved.includes('app.asar' + path.sep)) {
    const unpacked = resolved.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
    if (fs.existsSync(unpacked)) {
      return unpacked
    }
  }
  return resolved
}

export class AppDatabase {
  private db: Database | null = null
  private readonly filePath: string | null

  constructor(filePath: string | null) {
    this.filePath = filePath
  }

  async init(): Promise<void> {
    const wasmPath = resolveSqlWasmPath()
    const SQL = await initSqlJs({
      locateFile: () => wasmPath
    })

    if (this.filePath && fs.existsSync(this.filePath)) {
      const data = fs.readFileSync(this.filePath)
      this.db = new SQL.Database(data)
    } else {
      this.db = new SQL.Database()
    }

    this.migrate()
    this.persist()
  }

  get raw(): Database {
    if (!this.db) {
      throw new Error('AppDatabase has not been initialized.')
    }
    return this.db
  }

  private migrate(): void {
    const db = this.raw
    db.run(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        api_key_encrypted TEXT NOT NULL,
        base_url TEXT NOT NULL,
        ws_base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        max_concurrency INTEGER NOT NULL DEFAULT 1,
        pass_rate REAL NOT NULL DEFAULT 100,
        reviewed_sessions INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        cooldown_until INTEGER,
        daily_limited_until INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS supervisor_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        provider TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key_encrypted TEXT NOT NULL,
        model TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        project_path TEXT NOT NULL,
        base_branch TEXT NOT NULL,
        goal TEXT NOT NULL,
        status TEXT NOT NULL,
        auto_approve_plan INTEGER NOT NULL DEFAULT 0,
        auto_merge INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        scope_paths_json TEXT NOT NULL,
        acceptance_criteria_json TEXT NOT NULL,
        cli_type TEXT NOT NULL,
        status TEXT NOT NULL,
        worktree_path TEXT,
        branch_name TEXT,
        assigned_account_id TEXT,
        current_session_id TEXT,
        handoff_count INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        cli_type TEXT NOT NULL,
        external_session_id TEXT,
        status TEXT NOT NULL,
        user_turns INTEGER NOT NULL DEFAULT 0,
        assistant_and_tool_turns INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        cached_input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        tokens_per_sec REAL NOT NULL DEFAULT 0,
        pending_tool_calls INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS session_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        raw_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_events_session ON session_events(session_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_events_task ON session_events(task_id, timestamp);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS run_messages (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_run_messages_run ON run_messages(run_id, created_at);

      CREATE TABLE IF NOT EXISTS dsh_conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        permission_mode TEXT NOT NULL DEFAULT 'danger-full-access',
        model_label TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dsh_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        thinking TEXT,
        tool_calls_json TEXT,
        status TEXT NOT NULL DEFAULT 'done',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_dsh_messages_conv ON dsh_messages(conversation_id, created_at);
    `)

    // Safe additive migrations for existing SQLite databases
    const colStmt = db.prepare('PRAGMA table_info(accounts)')
    const existingCols = new Set<string>()
    while (colStmt.step()) {
      const row = colStmt.getAsObject()
      existingCols.add(String(row.name))
    }
    colStmt.free()

    const accountAdditions: Array<[string, string]> = [
      ['pirten_user_id', 'TEXT'],
      ['auth_token_encrypted', 'TEXT'],
      ['refresh_token_encrypted', 'TEXT'],
      ['token_expires_at', 'INTEGER'],
      ['strategy_mode', "TEXT NOT NULL DEFAULT 'manual'"],
      ['strategy_note', 'TEXT'],
      ['recommended_handoff_turns', 'INTEGER'],
      ['suspend_warning', 'TEXT'],
      ['failure_reasons_json', 'TEXT'],
      ['last_synced_at', 'INTEGER'],
      ['magpie_provider_id', 'TEXT'],
      ['magpie_synced_at', 'INTEGER'],
      ['gemini_api_key_encrypted', 'TEXT'],
      ['login_email', 'TEXT'],
      ['login_password_encrypted', 'TEXT']
    ]
    for (const [colName, colDef] of accountAdditions) {
      if (!existingCols.has(colName)) {
        db.run(`ALTER TABLE accounts ADD COLUMN ${colName} ${colDef}`)
      }
    }

    const ensureColumns = (table: string, cols: Array<[string, string]>) => {
      const stmt = db.prepare(`PRAGMA table_info(${table})`)
      const present = new Set<string>()
      while (stmt.step()) present.add(String(stmt.getAsObject().name))
      stmt.free()
      for (const [colName, colDef] of cols) {
        if (!present.has(colName)) {
          db.run(`ALTER TABLE ${table} ADD COLUMN ${colName} ${colDef}`)
        }
      }
    }

    ensureColumns('runs', [
      ['conversation_id', 'TEXT']
    ])
    ensureColumns('tasks', [
      ['model', 'TEXT'],
      ['reasoning_effort', "TEXT NOT NULL DEFAULT 'medium'"],
      ['conversation_id', 'TEXT']
    ])
    db.run('CREATE INDEX IF NOT EXISTS idx_tasks_conv ON tasks(conversation_id)')
    ensureColumns('sessions', [
      ['tokens_per_sec', 'REAL NOT NULL DEFAULT 0']
    ])
    ensureColumns('run_messages', [
      ['thinking', 'TEXT'],
      ['steps_json', 'TEXT']
    ])
    ensureColumns('dsh_conversations', [
      ['workspace_dir', 'TEXT'],
      ['pinned_account_id', 'TEXT']
    ])
    ensureColumns('dsh_messages', [
      ['blocks_json', 'TEXT'],
      ['started_at', 'INTEGER'],
      ['completed_at', 'INTEGER'],
      ['stop_reason', 'TEXT'],
      ['usage_json', 'TEXT']
    ])
  }

  /**
   * Atomically writes the SQLite binary image to disk via temp-file rename.
   * On Windows, retries transient EPERM/EBUSY/EACCES locks (e.g. antivirus/indexer)
   * and falls back to direct write if rename still fails.
   */
  persist(): void {
    if (!this.filePath || !this.db) return
    const dir = path.dirname(this.filePath)
    fs.mkdirSync(dir, { recursive: true })
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
    const buffer = Buffer.from(this.db.export())
    try {
      fs.writeFileSync(tmpPath, buffer)
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath)
      } catch {
        // ignore temp cleanup error
      }
      if ((err as NodeJS.ErrnoException)?.code === 'ENOSPC') {
        console.error(
          `[database] 磁盘空间不足 (ENOSPC)，本次 SQLite 落盘已跳过以避免进程崩溃：${this.filePath}`
        )
        return
      }
      throw err
    }

    const retryDelays = [25, 50, 100, 150, 250]
    const sleepBuf = new Int32Array(new SharedArrayBuffer(4))
    let lastErr: unknown = null

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        fs.renameSync(tmpPath, this.filePath)
        return
      } catch (err) {
        lastErr = err
        const code = (err as NodeJS.ErrnoException)?.code
        const isTransientLock = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES'
        if (!isTransientLock || attempt === retryDelays.length) {
          break
        }
        Atomics.wait(sleepBuf, 0, 0, retryDelays[attempt])
      }
    }

    try {
      fs.writeFileSync(this.filePath, buffer)
      try {
        fs.unlinkSync(tmpPath)
      } catch {
        // ignore temp cleanup error
      }
    } catch (fallbackErr) {
      try {
        fs.unlinkSync(tmpPath)
      } catch {
        // ignore temp cleanup error
      }
      if ((fallbackErr as NodeJS.ErrnoException)?.code === 'ENOSPC') {
        console.error(
          `[database] 磁盘空间不足 (ENOSPC)，SQLite 兜底写入已跳过以避免进程崩溃：${this.filePath}`
        )
        return
      }
      throw lastErr
    }
  }

  close(): void {
    if (this.db) {
      this.persist()
      this.db.close()
      this.db = null
    }
  }
}
