import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { shell } from 'electron'

const WINDOWS_ABS_PATH_RE = /^[a-zA-Z]:[\\/]/

function stripLineSuffix(rawPath: string): string {
  // Strip trailing #L12-L34 or :12(:34)? while preserving Windows drive letter (C:\...)
  let cleaned = rawPath.split('#')[0].split('?')[0]
  if (WINDOWS_ABS_PATH_RE.test(cleaned)) {
    cleaned = cleaned.replace(/^([a-zA-Z]:[\\/].*?):\d+(?::\d+)?$/, '$1')
  } else {
    cleaned = cleaned.replace(/:\d+(?::\d+)?$/, '')
  }
  return cleaned
}

/**
 * Extracts a local filesystem path from a `file://` URL or raw absolute path string
 * (stripping line/column suffixes like `#L10-L20` or `:42:3`).
 * Returns `null` for non-local URLs (e.g. `http://`, `https://`, `javascript:`).
 */
export function resolveLocalFilePath(rawHref: string): string | null {
  const trimmed = rawHref.trim()
  if (!trimmed) return null

  if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      parsed.hash = ''
      parsed.search = ''
      const fsPath = stripLineSuffix(fileURLToPath(parsed))
      return path.normalize(fsPath)
    } catch {
      return null
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !WINDOWS_ABS_PATH_RE.test(trimmed)) {
    return null
  }

  if (trimmed.startsWith('/') || WINDOWS_ABS_PATH_RE.test(trimmed)) {
    let candidate = stripLineSuffix(trimmed)
    try {
      candidate = decodeURIComponent(candidate)
    } catch {
      // Keep raw string if not valid percent-encoding
    }
    return path.normalize(candidate)
  }

  return null
}

/**
 * Safely opens an `http(s)://` URL in the OS default browser or a local `file://`/path
 * in the OS default viewer (falling back to revealing it in the file manager).
 * Rejects dangerous schemes such as `javascript:` or `data:`.
 */
export async function openSafeLink(rawHref: string): Promise<{ ok: boolean; error?: string }> {
  const href = rawHref.trim()
  if (!href) {
    return { ok: false, error: '无效链接。' }
  }

  if (/^https?:\/\//i.test(href)) {
    try {
      const parsed = new URL(href)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: '不支持打开该协议的链接。' }
      }
      await shell.openExternal(parsed.toString())
      return { ok: true }
    } catch {
      return { ok: false, error: `无效链接：${href}` }
    }
  }

  const localPath = resolveLocalFilePath(href)
  if (!localPath) {
    return { ok: false, error: '不支持打开该类型的链接。' }
  }

  if (!fs.existsSync(localPath)) {
    return { ok: false, error: `本地文件不存在：${localPath}` }
  }

  try {
    const openErr = await shell.openPath(localPath)
    if (openErr) {
      shell.showItemInFolder(localPath)
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '打开本地文件失败。' }
  }
}
