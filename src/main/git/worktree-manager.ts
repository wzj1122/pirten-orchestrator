import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { GitDiffResult, MergeResult } from '@shared/types'

const execFileAsync = promisify(execFile)

async function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true
  })
  return { stdout: stdout.toString(), stderr: stderr.toString() }
}

export class WorktreeManager {
  async verifyGitRepo(repoPath: string): Promise<{ valid: boolean; currentBranch: string; error?: string }> {
    try {
      if (!repoPath || !fs.existsSync(repoPath)) {
        return { valid: false, currentBranch: '', error: 'Directory does not exist.' }
      }
      await runGit(repoPath, ['rev-parse', '--is-inside-work-tree'])
      const { stdout } = await runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
      return { valid: true, currentBranch: stdout.trim() }
    } catch (err) {
      return {
        valid: false,
        currentBranch: '',
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async getRepoSummary(repoPath: string): Promise<string> {
    const check = await this.verifyGitRepo(repoPath)
    if (!check.valid) return `Non-git directory: ${repoPath}`
    let files = ''
    try {
      const { stdout } = await runGit(repoPath, ['ls-files'])
      const lines = stdout.split(/\r?\n/).filter(Boolean)
      files = lines.slice(0, 120).join('\n')
      if (lines.length > 120) {
        files += `\n... (${lines.length - 120} more files)`
      }
    } catch {
      files = '(unable to list tracked files)'
    }
    return `Repository: ${repoPath}\nBranch: ${check.currentBranch}\nTracked files:\n${files}`
  }

  async createWorktree(
    repoPath: string,
    baseBranch: string,
    branchName: string,
    worktreePath: string
  ): Promise<void> {
    fs.mkdirSync(path.dirname(worktreePath), { recursive: true })
    if (fs.existsSync(worktreePath)) {
      throw new Error(`Worktree path already exists: ${worktreePath}`)
    }
    await runGit(repoPath, ['worktree', 'add', '-b', branchName, worktreePath, baseBranch])
  }

  async getWorktreeDiff(worktreePath: string, baseBranch: string, branchName: string): Promise<GitDiffResult> {
    const statusRes = await runGit(worktreePath, ['status', '--short', '--untracked-files=all'])
    let committedDiff = ''
    try {
      const diffRes = await runGit(worktreePath, ['diff', `${baseBranch}...HEAD`])
      committedDiff = diffRes.stdout
    } catch {
      committedDiff = ''
    }
    const workingDiffRes = await runGit(worktreePath, ['diff'])
    const untrackedPreviews: string[] = []
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      if (!line.startsWith('?? ')) continue
      const rel = line.slice(3).trim().replace(/^"(.*)"$/, '$1')
      if (!rel) continue
      const fullPath = path.join(worktreePath, rel)
      try {
        const stat = fs.statSync(fullPath)
        if (!stat.isFile() || stat.size > 256 * 1024) continue
        const raw = fs.readFileSync(fullPath)
        if (raw.includes(0)) continue // skip binary
        const textLines = raw.toString('utf8').split(/\r?\n/)
        const previewLines = textLines.slice(0, 120).map((l) => `+${l}`)
        if (textLines.length > 120) {
          previewLines.push(`... (共 ${textLines.length} 行，仅预览前 120 行)`)
        }
        untrackedPreviews.push(
          `diff --git a/${rel} b/${rel}\nnew file\n--- /dev/null\n+++ b/${rel}\n${previewLines.join('\n')}`
        )
      } catch {
        // ignore unreadable files
      }
    }
    const combinedDiff = [
      committedDiff.trim(),
      workingDiffRes.stdout.trim(),
      ...untrackedPreviews
    ]
      .filter(Boolean)
      .join('\n\n')
    const statusShort = statusRes.stdout.trim()
    return {
      branchName,
      baseBranch,
      statusShort,
      diff: combinedDiff,
      hasChanges: Boolean(statusShort || combinedDiff)
    }
  }

  async mergeWorktreeBranch(
    repoPath: string,
    targetBranch: string,
    sourceBranch: string,
    options?: {
      worktreePath?: string
      commitMessage?: string
      cleanupAfterMerge?: boolean
    }
  ): Promise<MergeResult> {
    try {
      // Auto-commit uncommitted edits inside the worker worktree so `git merge` never silently says "Already up to date."
      if (options?.worktreePath && fs.existsSync(options.worktreePath)) {
        const { stdout: statusOut } = await runGit(options.worktreePath, ['status', '--porcelain'])
        if (statusOut.trim().length > 0) {
          await runGit(options.worktreePath, ['add', '-A'])
          // Keep temporary HANDOFF.md out of the merged main branch
          try {
            await runGit(options.worktreePath, ['reset', '--', 'HANDOFF.md'])
          } catch {
            // ignore if HANDOFF.md is absent
          }
          const { stdout: stagedOut } = await runGit(options.worktreePath, ['diff', '--cached', '--name-only'])
          if (stagedOut.trim().length > 0) {
            const msg = options.commitMessage?.trim() || `feat: complete ${sourceBranch}`
            await runGit(options.worktreePath, [
              '-c',
              'user.name=Pirten Worker',
              '-c',
              'user.email=worker@pirten.local',
              'commit',
              '-m',
              msg
            ])
          }
        }
      }

      await runGit(repoPath, ['checkout', targetBranch])
      const { stdout } = await runGit(repoPath, [
        'merge',
        '--no-ff',
        sourceBranch,
        '-m',
        options?.commitMessage?.trim() || `Merge ${sourceBranch} into ${targetBranch}`
      ])

      if (options?.cleanupAfterMerge && options.worktreePath) {
        try {
          await this.removeWorktree(repoPath, options.worktreePath, sourceBranch)
        } catch {
          // Non-fatal cleanup error; merge already succeeded
        }
      }

      return {
        merged: true,
        conflict: false,
        message: stdout.trim() || `Merged ${sourceBranch} into ${targetBranch}.`
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const isConflict = /conflict/i.test(message)
      if (isConflict) {
        try {
          await runGit(repoPath, ['merge', '--abort'])
        } catch {
          // Leave repo untouched if abort is unnecessary
        }
      }
      return {
        merged: false,
        conflict: isConflict,
        message
      }
    }
  }

  async removeWorktree(repoPath: string, worktreePath: string, deleteBranch?: string): Promise<void> {
    if (fs.existsSync(worktreePath)) {
      await runGit(repoPath, ['worktree', 'remove', '--force', worktreePath])
    }
    if (deleteBranch) {
      try {
        await runGit(repoPath, ['branch', '-D', deleteBranch])
      } catch {
        // Ignore if branch was already removed
      }
    }
  }
}
