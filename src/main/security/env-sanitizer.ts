const SAFE_ENV_ALLOWLIST = new Set<string>([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'OS',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'NODE_ENV',
  'SHELL',
  'USER',
  'USERNAME',
  'LOGNAME',
  'XDG_RUNTIME_DIR',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy'
])

const FORBIDDEN_KEY_PATTERN =
  /(API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET|SUPERVISOR|OPENAI|ANTHROPIC|GEMINI|CLAUDE|AWS_|GITHUB_TOKEN|GH_TOKEN|GITLAB_TOKEN)/i

/**
 * Builds a strictly sanitized environment for Worker CLI child processes.
 * Ensures Supervisor Agent keys and host credentials NEVER leak into Pirten worker sessions.
 */
export function buildWorkerEnv(
  extraVars: Record<string, string> = {},
  sourceEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = {}

  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue
    const upper = key.toUpperCase()
    if (SAFE_ENV_ALLOWLIST.has(key) || SAFE_ENV_ALLOWLIST.has(upper)) {
      if (!FORBIDDEN_KEY_PATTERN.test(key)) {
        sanitized[key] = value
      }
    }
  }

  for (const [key, value] of Object.entries(extraVars)) {
    sanitized[key] = value
  }

  sanitized.PIRTEN_MANAGED_WORKER = '1'
  return sanitized
}
