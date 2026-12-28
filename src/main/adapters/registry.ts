import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { CliType, EnvironmentCheckResult } from '@shared/types'
import { ClaudeCodeAdapter } from './claude-code-adapter'
import {
  CLI_PACKAGES,
  DSH_PACKAGE,
  probeCliVersion,
  resolveDshCliBinary,
  resolveNodeInfo,
  resolveNpmInfo
} from './cli-installer'
import { CodexAdapter } from './codex-adapter'
import { GeminiCliAdapter } from './gemini-cli-adapter'
import { OpenCodeAdapter } from './opencode-adapter'
import type { CliAdapter } from './types'

const execFileAsync = promisify(execFile)

export interface BinaryPathSettings {
  codexBinaryPath?: string
  claudeBinaryPath?: string
  opencodeBinaryPath?: string
  geminiBinaryPath?: string
}

export class AdapterRegistry {
  private readonly adapters = new Map<CliType, CliAdapter>()

  constructor() {
    this.register(new CodexAdapter())
    this.register(new ClaudeCodeAdapter())
    this.register(new OpenCodeAdapter())
    this.register(new GeminiCliAdapter())
  }

  register(adapter: CliAdapter): void {
    this.adapters.set(adapter.type, adapter)
  }

  get(type: CliType): CliAdapter {
    const adapter = this.adapters.get(type)
    if (!adapter) throw new Error(`Unknown CLI adapter: ${type}`)
    return adapter
  }

  list(): CliAdapter[] {
    return Array.from(this.adapters.values())
  }

  async checkEnvironment(paths: BinaryPathSettings = {}): Promise<EnvironmentCheckResult> {
    const checkTool = async (cmd: string, args: string[]) => {
      try {
        const { stdout, stderr } = await execFileAsync(cmd, args, {
          shell: process.platform === 'win32',
          windowsHide: true
        })
        const version = (stdout || stderr).toString().trim().split(/\r?\n/)[0] || 'installed'
        return { available: true, version }
      } catch (err) {
        return {
          available: false,
          version: null,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }

    const checkDsh = async () => {
      const dshPath = await resolveDshCliBinary()
      if (!dshPath) {
        return {
          available: false,
          version: null,
          path: null,
          installPackage: DSH_PACKAGE.npmPackage,
          error: 'dsh command not found'
        }
      }
      try {
        const version = await probeCliVersion(dshPath)
        return {
          available: true,
          version,
          path: dshPath,
          installPackage: DSH_PACKAGE.npmPackage
        }
      } catch (err) {
        return {
          available: false,
          version: null,
          path: dshPath,
          installPackage: DSH_PACKAGE.npmPackage,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }

    const [node, npm, dsh, git, bwrap, codex, claude, opencode, gemini] = await Promise.all([
      resolveNodeInfo(),
      resolveNpmInfo(),
      checkDsh(),
      checkTool('git', ['--version']),
      process.platform === 'linux'
        ? checkTool('bwrap', ['--version'])
        : Promise.resolve({ available: false, version: null }),
      this.get('codex').checkEnvironment(paths.codexBinaryPath),
      this.get('claude-code').checkEnvironment(paths.claudeBinaryPath),
      this.get('opencode').checkEnvironment(paths.opencodeBinaryPath),
      this.get('gemini-cli').checkEnvironment(paths.geminiBinaryPath)
    ])

    const checkByType = {
      codex,
      'claude-code': claude,
      opencode,
      'gemini-cli': gemini
    }

    const adapters = this.list().map((adapter) => {
      const env = checkByType[adapter.type]
      return {
        type: adapter.type,
        displayName: adapter.displayName,
        supported: adapter.supported,
        available: env.available,
        version: env.version,
        path: env.path,
        installPackage: CLI_PACKAGES[adapter.type].npmPackage
      }
    })

    return {
      platform: process.platform,
      node,
      npm,
      dsh,
      git,
      codex,
      claude,
      opencode,
      bwrap,
      adapters
    }
  }
}
