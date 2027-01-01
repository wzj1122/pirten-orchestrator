import React, { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Button,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Modal,
  Popover,
  Segmented,
  Select,
  Space,
  Tag,
  Tooltip,
  message
} from 'antd'
import {
  Activity,
  AlertCircle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitMerge,
  History,
  ListChecks,
  Loader2,
  MessageSquare,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  Sparkles,
  Square,
  Target,
  Terminal,
  Trash2,
  Wrench,
  X,
  Zap
} from 'lucide-react'
import { MIN_SAFE_ASSISTANT_TURNS, MIN_USER_TURNS } from '@shared/pirten-rules'
import {
  formatMessageClock,
  formatRunDuration,
  getReasoningPreview,
  LIVE_RUN_CLOCK_INTERVAL_MS,
  useCalendarDay
} from '../utils/dsh-time'
import type {
  AccountRecord,
  AppSettings,
  DshConversation,
  DshMessageItem,
  DshPermissionPreset,
  DshRuntimeState,
  DshToolCallItem,
  GitDiffResult,
  OrchestrationRun,
  SessionEvent,
  SessionRecord,
  SupervisorProfile,
  TaskRecord,
  WorkerSettledEvent
} from '@shared/types'

interface WorkspaceViewProps {
  runs: OrchestrationRun[]
  tasks: TaskRecord[]
  sessions: SessionRecord[]
  accounts: AccountRecord[]
  supervisorProfiles: SupervisorProfile[]
  settings: AppSettings
  onRefresh: () => void
  onOpenSettings: () => void
  onOpenOnboarding?: () => void
  onNavigateTab?: (tab: 'workspace' | 'accounts' | 'supervisor' | 'settings') => void
}

const TASK_STATUS_META: Record<TaskRecord['status'], { label: string; color: string }> = {
  queued: { label: '排队中', color: 'default' },
  running: { label: '执行中', color: 'processing' },
  handing_off: { label: '交接中', color: 'warning' },
  verifying: { label: '验收中', color: 'cyan' },
  ready_to_merge: { label: '待合并', color: 'success' },
  merged: { label: '已合并', color: 'green' },
  failed: { label: '失败', color: 'error' },
  paused: { label: '已暂停', color: 'default' }
}

const DSH_STATUS_META: Record<DshRuntimeState['status'], { label: string; color: string }> = {
  stopped: { label: '已停止', color: 'default' },
  starting: { label: '启动中', color: 'processing' },
  running: { label: '运行中', color: 'success' },
  error: { label: '异常', color: 'error' },
  not_installed: { label: '未安装 dsh', color: 'warning' }
}

const PERMISSION_OPTIONS: Array<{ value: DshPermissionPreset; label: string }> = [
  { value: 'danger-full-access', label: '完全权限' },
  { value: 'workspace-write', label: '工作区内修改' },
  { value: 'read-only', label: '只读模式' }
]

const ARCHIVE_AGE_MS = 12 * 60 * 60 * 1000
const SYSTEM_REMINDER_RE = /<system-reminder>[\s\S]*?<\/system-reminder>/gi

function getFolderDisplayName(
  dirPath: string | null | undefined,
  defaultDir?: string
): { key: string; name: string; fullPath: string } {
  const effective = (dirPath ?? '').trim() || (defaultDir ?? '').trim()
  if (!effective) {
    return { key: '__unassigned__', name: '默认工作区', fullPath: '' }
  }
  const normalized = effective.replace(/\\/g, '/').replace(/\/+$/, '')
  const segments = normalized.split('/').filter(Boolean)
  const name = segments.length > 0 ? segments[segments.length - 1] : normalized
  return {
    key: normalized.toLowerCase(),
    name,
    fullPath: effective
  }
}

function stripSystemReminders(text: string): string {
  return text.replace(SYSTEM_REMINDER_RE, '').trim()
}

interface SystemNoticeView {
  kind: 'compact' | 'context'
  label: string
  body: string
  isMarkdown: boolean
}

const CONTEXT_KIND_LABELS: Record<string, { label: string; kind: 'compact' | 'context'; isMarkdown?: boolean }> = {
  'compact-checkpoint': { label: '上下文已自动压缩（点击查看接手摘要）', kind: 'compact', isMarkdown: true },
  compaction: { label: '上下文压缩状态', kind: 'compact' },
  'agent-instructions': { label: '已注入工作区规则（AGENTS.md）', kind: 'context' },
  'runtime-context': { label: '已同步运行环境与权限上下文', kind: 'context' },
  'working-directory-context': { label: '已同步当前工作目录上下文', kind: 'context' },
  'time-context': { label: '时间上下文', kind: 'context' },
  'skill-catalog': { label: '已加载技能目录', kind: 'context' },
  'skill-invocation': { label: '已调用技能上下文', kind: 'context' },
  'session-reference': { label: '已注入会话引用上下文', kind: 'context' },
  'latest-reminder': { label: '系统过程提醒', kind: 'context' },
  'repeat-tool-reminder': { label: '重复工具调用提醒', kind: 'context' },
  'developer-message': { label: '系统开发者指令', kind: 'context' },
  'request-context': { label: '请求上下文与模型信息', kind: 'context' },
  'llm-retry': { label: '模型调用重试', kind: 'context' },
  command: { label: '执行斜杠命令', kind: 'context' },
  aborted: { label: '已手动停止当前调度轮次', kind: 'context' },
  'turn-max-tokens': { label: '本轮输出达到 Token 上限', kind: 'context' }
}

function classifySystemNotice(msg: DshMessageItem): SystemNoticeView | null {
  const raw = (msg.content ?? '').trim()
  const tagged = raw.match(/^\[dsh-context:([^\]]+)\]\n?([\s\S]*)$/i)
  if (tagged) {
    const sourceKind = tagged[1].trim()
    const body = tagged[2].trim()
    const meta = CONTEXT_KIND_LABELS[sourceKind]
    if (sourceKind === 'time-context') {
      const tsMatch = body.match(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/)
      return {
        kind: 'context',
        label: tsMatch ? `时间上下文 · ${tsMatch[1]} ${tsMatch[2]}` : '时间上下文',
        body,
        isMarkdown: false
      }
    }
    return {
      kind: meta?.kind ?? 'context',
      label: meta?.label ?? `系统上下文注入（${sourceKind}）`,
      body,
      isMarkdown: Boolean(meta?.isMarkdown)
    }
  }

  const looksInjected =
    msg.role === 'system' ||
    raw.startsWith('<system-reminder>') ||
    /<compacted-summary>/i.test(raw) ||
    raw.startsWith('This is an automatically generated checkpoint')
  if (!looksInjected) return null

  if (raw.startsWith('This is an automatically generated checkpoint') || /<compacted-summary>/i.test(raw)) {
    const match = raw.match(/<compacted-summary>([\s\S]*?)<\/compacted-summary>/i)
    const body = (match ? match[1] : raw).trim()
    return {
      kind: 'compact',
      label: '上下文已自动压缩（点击查看接手摘要）',
      body,
      isMarkdown: true
    }
  }

  const cleaned = raw
    .replace(/^\s*<system-reminder>\s*/i, '')
    .replace(/\s*<\/system-reminder>\s*$/i, '')
    .trim()

  if (/workspace instructions|AGENTS\.md/i.test(cleaned)) {
    return {
      kind: 'context',
      label: '已注入工作区规则（AGENTS.md）',
      body: cleaned,
      isMarkdown: false
    }
  }
  if (/Current working directory:|describes your current session/i.test(cleaned)) {
    return {
      kind: 'context',
      label: '已同步运行环境与权限上下文',
      body: cleaned,
      isMarkdown: false
    }
  }
  if (/<available_skills>|following skills are available/i.test(cleaned)) {
    return {
      kind: 'context',
      label: '已加载技能目录',
      body: cleaned,
      isMarkdown: false
    }
  }
  if (/Time sampled while preparing/i.test(cleaned)) {
    const tsMatch = cleaned.match(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/)
    const label = tsMatch ? `时间上下文 · ${tsMatch[1]} ${tsMatch[2]}` : '时间上下文'
    return {
      kind: 'context',
      label,
      body: cleaned,
      isMarkdown: false
    }
  }
  return {
    kind: 'context',
    label: '系统上下文注入',
    body: cleaned,
    isMarkdown: false
  }
}

function isActiveTask(task: TaskRecord, nowMs: number): boolean {
  if (task.status === 'running' || task.status === 'handing_off' || task.status === 'verifying') {
    return true
  }
  if (task.status === 'queued' || task.status === 'ready_to_merge') {
    return nowMs - task.updatedAt <= ARCHIVE_AGE_MS
  }
  return false
}

function formatTokensCompact(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  if (tokens < 1000) return String(Math.round(tokens))
  if (tokens < 100_000) return `${(tokens / 1000).toFixed(1)}K`
  return `${Math.round(tokens / 1000)}K`
}

function formatSpeed(tokensPerSec: number, isRunning: boolean): string {
  if (Number.isFinite(tokensPerSec) && tokensPerSec > 0) {
    return `${tokensPerSec.toFixed(1)} tok/s`
  }
  return isRunning ? '计算中…' : '—'
}

interface TimelineToolItem {
  id: string
  label: string
  done: boolean
  detail?: string
}

function prettyJsonIfPossible(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2)
    } catch {
      return trimmed
    }
  }
  return trimmed
}

function parseToolDetail(detail?: string): { args?: string; result?: string } {
  if (!detail || !detail.trim()) return {}
  if (detail.startsWith('→ ')) {
    const res = prettyJsonIfPossible(detail.slice(2))
    return res ? { result: res } : {}
  }
  const sepIdx = detail.indexOf('\n→ ')
  if (sepIdx >= 0) {
    const args = prettyJsonIfPossible(detail.slice(0, sepIdx))
    const result = prettyJsonIfPossible(detail.slice(sepIdx + 3))
    return {
      ...(args ? { args } : {}),
      ...(result ? { result } : {})
    }
  }
  const args = prettyJsonIfPossible(detail)
  return args ? { args } : {}
}

function extractWorkerToolDetail(event: SessionEvent): string | undefined {
  if (event.rawJson) {
    try {
      const parsed = JSON.parse(event.rawJson) as Record<string, unknown>
      const item =
        parsed.item && typeof parsed.item === 'object'
          ? (parsed.item as Record<string, unknown>)
          : null
      if (item) {
        const parts: string[] = []
        if (typeof item.command === 'string' && item.command.trim()) {
          parts.push(`命令: ${item.command.trim()}`)
        }
        if (item.arguments !== undefined && item.arguments !== null) {
          const argStr =
            typeof item.arguments === 'string'
              ? prettyJsonIfPossible(item.arguments)
              : JSON.stringify(item.arguments, null, 2)
          if (argStr) parts.push(argStr)
        }
        if (Array.isArray(item.changes) && item.changes.length > 0) {
          const lines = item.changes
            .map((c) => {
              if (!c || typeof c !== 'object') return null
              const rec = c as Record<string, unknown>
              const kind = typeof rec.kind === 'string' && rec.kind.trim() ? rec.kind.trim() : 'update'
              const p = typeof rec.path === 'string' ? rec.path.trim() : ''
              return p ? `- [${kind}] ${p}` : null
            })
            .filter((v): v is string => Boolean(v))
          if (lines.length > 0) {
            parts.push(`变更文件:\n${lines.join('\n')}`)
          }
        }
        if (typeof item.aggregated_output === 'string' && item.aggregated_output.trim()) {
          parts.push(`→ ${item.aggregated_output.trim()}`)
        } else if (typeof item.output === 'string' && item.output.trim()) {
          parts.push(`→ ${item.output.trim()}`)
        }
        if (parts.length > 0) {
          return parts.join('\n')
        }
      }
      return JSON.stringify(parsed, null, 2)
    } catch {
      return event.rawJson
    }
  }
  const summary = event.summary.trim()
  return summary || undefined
}

function isLegacyReasoningEvent(e: SessionEvent): boolean {
  if (e.kind === 'thinking') return true
  if (e.kind === 'assistant' && e.rawJson) {
    try {
      const parsed = JSON.parse(e.rawJson) as Record<string, unknown>
      const item =
        parsed.item && typeof parsed.item === 'object'
          ? (parsed.item as Record<string, unknown>)
          : null
      if (item?.type === 'reasoning') return true
    } catch {
      // ignore
    }
  }
  return false
}

function extractReadableToolLabel(e: SessionEvent, fallback: string): string {
  if (fallback && fallback !== 'tool_call') return fallback
  if (e.rawJson) {
    try {
      const parsed = JSON.parse(e.rawJson) as Record<string, unknown>
      const item =
        parsed.item && typeof parsed.item === 'object'
          ? (parsed.item as Record<string, unknown>)
          : null
      if (item) {
        const candidate = item.command ?? item.name ?? item.tool
        if (typeof candidate === 'string' && candidate.trim()) {
          return candidate.trim()
        }
        if (Array.isArray(item.changes) && item.changes[0] && typeof item.changes[0] === 'object') {
          const p = (item.changes[0] as Record<string, unknown>).path
          if (typeof p === 'string' && p) return `file_change: ${p}`
        }
      }
    } catch {
      // ignore
    }
  }
  return fallback || 'tool'
}

type GitStatusEntry = { code: string; label: string; color: string; filePath: string }

function parseGitStatusEntries(statusShort: string): GitStatusEntry[] {
  return statusShort
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => {
      const code = line.slice(0, 2)
      const filePath = line.slice(3).trim()
      if (code === '??') return { code, label: '新增', color: 'green', filePath }
      if (code.includes('D')) return { code, label: '删除', color: 'red', filePath }
      if (code.includes('R')) return { code, label: '重命名', color: 'purple', filePath }
      if (code.includes('A')) return { code, label: '暂存', color: 'green', filePath }
      return { code, label: '修改', color: 'blue', filePath }
    })
}

type TimelineBlock =
  | { id: string; type: 'user'; text: string }
  | { id: string; type: 'thinking'; text: string }
  | { id: string; type: 'assistant'; text: string }
  | { id: string; type: 'tool_group'; items: TimelineToolItem[]; running: boolean }
  | { id: string; type: 'system'; text: string }
  | { id: string; type: 'error'; text: string }

function cleanToolLabel(summary: string): string {
  return summary
    .replace(/^Tool (?:started|finished):\s*/i, '')
    .replace(/^\/bin\/(?:bash|sh)\s+-lc\s+/i, '')
    .replace(/^['"](.*)['"]$/, '$1')
    .trim()
}

function isBareToolCallWrapper(e: SessionEvent): boolean {
  if (!e.rawJson) return false
  try {
    const parsed = JSON.parse(e.rawJson) as Record<string, unknown>
    const item =
      parsed.item && typeof parsed.item === 'object'
        ? (parsed.item as Record<string, unknown>)
        : null
    if (item?.type !== 'tool_call') return false
    return !item.command && item.arguments === undefined && item.output === undefined && item.aggregated_output === undefined
  } catch {
    return false
  }
}

function buildTimelineBlocks(events: SessionEvent[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = []
  let activeGroup: { id: string; type: 'tool_group'; items: TimelineToolItem[]; running: boolean } | null = null

  const flushGroup = () => {
    if (activeGroup && activeGroup.items.length > 0) {
      activeGroup.running = activeGroup.items.some((i) => !i.done)
      blocks.push(activeGroup)
    }
    activeGroup = null
  }

  for (const e of events) {
    if (e.kind === 'token_usage') continue
    if (e.kind === 'tool_start' || e.kind === 'tool_end') {
      if (isBareToolCallWrapper(e)) continue
      const label = extractReadableToolLabel(e, cleanToolLabel(e.summary))
      if (!label) continue
      if (!activeGroup) {
        activeGroup = { id: `tg_${e.id}`, type: 'tool_group', items: [], running: false }
      }
      const detail = extractWorkerToolDetail(e)
      if (e.kind === 'tool_start') {
        activeGroup.items.push({ id: e.id, label, done: false, detail })
      } else {
        const pendingIdx = activeGroup.items.findIndex((item) => !item.done && item.label === label)
        if (pendingIdx >= 0) {
          const existing = activeGroup.items[pendingIdx]
          activeGroup.items[pendingIdx] = {
            ...existing,
            done: true,
            detail: detail ? (existing.detail && existing.detail !== detail ? `${existing.detail}\n${detail}` : detail) : existing.detail
          }
        } else {
          activeGroup.items.push({ id: e.id, label, done: true, detail })
        }
      }
      continue
    }

    flushGroup()
    if (e.kind === 'user') {
      blocks.push({ id: e.id, type: 'user', text: e.summary })
    } else if (isLegacyReasoningEvent(e)) {
      const text = e.summary.trim()
      if (!text) continue
      const prev = blocks[blocks.length - 1]
      if (prev && prev.type === 'thinking') prev.text = `${prev.text}\n\n${text}`
      else blocks.push({ id: e.id, type: 'thinking', text })
    } else if (e.kind === 'assistant') {
      const text = e.summary.trim()
      if (!text) continue
      const prev = blocks[blocks.length - 1]
      if (prev && prev.type === 'assistant') prev.text = `${prev.text}\n\n${text}`
      else blocks.push({ id: e.id, type: 'assistant', text })
    } else if (e.kind === 'error') {
      blocks.push({ id: e.id, type: 'error', text: e.summary })
    } else if (e.kind === 'handoff' || e.kind === 'system') {
      const text = e.summary.trim()
      if (text) blocks.push({ id: e.id, type: 'system', text })
    }
  }
  flushGroup()
  return blocks
}

/**
 * Live elapsed-time indicator isolated from transcript re-renders (matches DSH RunningStatus.tsx).
 */
const RunningStatusBar: React.FC<{ startTime?: number }> = React.memo(({ startTime }) => {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (startTime === undefined) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), LIVE_RUN_CLOCK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [startTime])

  const parts = startTime !== undefined ? formatRunDuration(Math.max(1000, now - startTime)) : null

  return (
    <div className="dsh-running-bar" data-chat-running="">
      <span className="dsh-running-divider" aria-hidden="true" />
      <span className="dsh-running-content">
        <Loader2 size={13} className="spin-icon" color="#60a5fa" />
        <span className="dsh-shimmer-text">
          {parts ? (
            <>
              深度求索中，用时{' '}
              {parts.map((p, i) => (
                <span key={i} className={p.numeric ? 'dsh-duration-num' : undefined}>
                  {p.text}
                </span>
              ))}
              {' ···'}
            </>
          ) : (
            '深度求索中 ···'
          )}
        </span>
      </span>
    </div>
  )
})

/**
 * Copy + date-aware clock row matching DSH MessageIconActions.tsx.
 */
const MessageActionsRow: React.FC<{
  text: string
  time?: number | null
  clock: 'start' | 'end'
  alwaysVisible?: boolean
  usageTotal?: number
  calendarDay: number
}> = React.memo(({ text, time, clock, alwaysVisible = false, usageTotal, calendarDay }) => {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const clockEl =
    typeof time === 'number' && Number.isFinite(time) ? (
      <span className="dsh-msg-time">{formatMessageClock(time, calendarDay)}</span>
    ) : null

  return (
    <div className={`dsh-msg-actions${alwaysVisible ? ' always' : ''}`}>
      {clock === 'start' && clockEl}
      {text && (
        <Tooltip title={copied ? '已复制' : '复制'}>
          <button type="button" className="dsh-msg-action-btn" aria-label="复制" onClick={handleCopy}>
            {copied ? <Check size={12} color="#4ade80" /> : <Copy size={12} />}
          </button>
        </Tooltip>
      )}
      {typeof usageTotal === 'number' && usageTotal > 0 && (
        <span className="dsh-msg-time">用量 {usageTotal.toLocaleString()}</span>
      )}
      {clock === 'end' && clockEl}
    </div>
  )
})

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  tasks,
  sessions,
  accounts,
  supervisorProfiles,
  settings,
  onRefresh,
  onOpenOnboarding,
  onNavigateTab
}) => {
  const [dshState, setDshState] = useState<DshRuntimeState>({
    status: 'stopped',
    url: null,
    dshHome: '',
    dshBinary: null,
    mcpPort: null,
    error: null
  })
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [expandedConvTasks, setExpandedConvTasks] = useState<Set<string>>(() => new Set())
  const [legacyTasksExpanded, setLegacyTasksExpanded] = useState(false)
  const [setupBannerDismissed, setSetupBannerDismissed] = useState(false)
  const [busyDsh, setBusyDsh] = useState(false)
  const [autoWakeDsh, setAutoWakeDsh] = useState(true)
  const autoWakeRef = useRef(true)
  autoWakeRef.current = autoWakeDsh

  // Native DSH SDK chat state
  const [conversations, setConversations] = useState<DshConversation[]>([])
  const conversationsRef = useRef<DshConversation[]>([])
  conversationsRef.current = conversations
  const [activeConvId, setActiveConvId] = useState<string | null>(null)
  const activeConvIdRef = useRef<string | null>(null)
  activeConvIdRef.current = activeConvId
  const [openTabIds, setOpenTabIds] = useState<string[]>([])
  const [closedTabIds, setClosedTabIds] = useState<Set<string>>(() => new Set())
  const [unreadConvIds, setUnreadConvIds] = useState<Set<string>>(() => new Set())
  const [messages, setMessages] = useState<DshMessageItem[]>([])
  const [draftByConv, setDraftByConv] = useState<Record<string, string>>({})
  const [attachmentsByConv, setAttachmentsByConv] = useState<Record<string, string[]>>({})
  const [sendingByConv, setSendingByConv] = useState<Record<string, boolean>>({})
  const [abortingByConv, setAbortingByConv] = useState<Record<string, boolean>>({})
  const draftKey = activeConvId ?? '__new__'
  const composerText = draftByConv[draftKey] ?? ''
  const attachments = attachmentsByConv[draftKey] ?? []
  const sending = Boolean(activeConvId && sendingByConv[activeConvId])
  const aborting = Boolean(activeConvId && abortingByConv[activeConvId])
  const setComposerText = (val: string | ((prev: string) => string)) => {
    const key = activeConvIdRef.current ?? '__new__'
    setDraftByConv((prev) => {
      const current = prev[key] ?? ''
      const next = typeof val === 'function' ? val(current) : val
      return { ...prev, [key]: next }
    })
  }
  const setAttachments = (val: string[] | ((prev: string[]) => string[])) => {
    const key = activeConvIdRef.current ?? '__new__'
    setAttachmentsByConv((prev) => {
      const current = prev[key] ?? []
      const next = typeof val === 'function' ? val(current) : val
      return { ...prev, [key]: next }
    })
  }
  const [queuedByConv, setQueuedByConv] = useState<
    Record<string, Array<{ id: string; text: string; filePaths: string[] }>>
  >({})
  const [queuePausedByConv, setQueuePausedByConv] = useState<Record<string, boolean>>({})
  const [queueExpandedByConv, setQueueExpandedByConv] = useState<Record<string, boolean>>({})
  const [editingQueueItem, setEditingQueueItem] = useState<{ id: string; text: string } | null>(null)
  const [expandedTurnProcess, setExpandedTurnProcess] = useState<Set<string>>(() => new Set())
  const [followingTail, setFollowingTail] = useState(true)
  const followingTailRef = useRef(true)
  const chatScrollRef = useRef<HTMLDivElement | null>(null)
  const calendarDay = useCalendarDay()
  const [plusOpen, setPlusOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historySearch, setHistorySearch] = useState('')
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active'>('all')
  const [historyGroupMode, setHistoryGroupMode] = useState<'folder' | 'time'>('folder')
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set())
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<DshConversation[]>([])
  const chatEndRef = useRef<HTMLDivElement | null>(null)
  const pendingWakeEventsRef = useRef<WorkerSettledEvent[]>([])
  const wakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Live worker inspection drawer
  const [inspectTaskId, setInspectTaskId] = useState<string | null>(null)
  const [inspectEvents, setInspectEvents] = useState<SessionEvent[]>([])
  const [inspectDiff, setInspectDiff] = useState<GitDiffResult | null>(null)
  const [followupText, setFollowupText] = useState('')
  const [sendingFollowup, setSendingFollowup] = useState(false)
  const [refreshingDiff, setRefreshingDiff] = useState(false)
  const [inspectViewMode, setInspectViewMode] = useState<'timeline' | 'diff' | 'raw'>('timeline')
  const [expandedToolGroups, setExpandedToolGroups] = useState<Set<string>>(() => new Set())
  const [expandedPrompts, setExpandedPrompts] = useState<Set<string>>(() => new Set())
  const [expandedThinking, setExpandedThinking] = useState<Set<string>>(() => new Set())
  const [expandedChatTools, setExpandedChatTools] = useState<Set<string>>(() => new Set())
  const [expandedChatToolDetails, setExpandedChatToolDetails] = useState<Set<string>>(() => new Set())
  const [expandedWorkerToolDetails, setExpandedWorkerToolDetails] = useState<Set<string>>(() => new Set())
  const [expandedWorkerThinking, setExpandedWorkerThinking] = useState<Set<string>>(() => new Set())
  const [expandedSystemNotices, setExpandedSystemNotices] = useState<Set<string>>(() => new Set())
  const eventsEndRef = useRef<HTMLDivElement | null>(null)
  const inspectScrollPendingRef = useRef(false)

  const markdownComponents = useMemo(
    () => ({
      a: ({
        href,
        children,
        ...props
      }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
        <a
          {...props}
          href={href}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            if (!href) return
            void window.pirtenApi
              .openLink(href)
              .then((res) => {
                if (!res.ok) {
                  message.warning(res.error ?? '无法打开该链接。')
                }
              })
              .catch(() => {
                message.warning('无法打开该链接。')
              })
          }}
        >
          {children}
        </a>
      )
    }),
    []
  )

  const refreshConversations = async (selectFirstIfEmpty = false) => {
    const list = await window.pirtenApi.dshListConversations().catch(() => [])
    setConversations(list)
    if (selectFirstIfEmpty && !activeConvIdRef.current && list.length > 0) {
      setActiveConvId(list[0].id)
      setOpenTabIds((prev) => (prev.includes(list[0].id) ? prev : [...prev, list[0].id]))
    }
  }

  useEffect(() => {
    void window.pirtenApi.dshGetStatus().then(setDshState).catch(() => {})
    void refreshConversations(true)
    const offStatus = window.pirtenApi.onDshStatus((next) => setDshState(next))
    const offStream = window.pirtenApi.onDshStream((evt) => {
      if (evt.conversationId !== activeConvIdRef.current) {
        if (evt.kind === 'done' || evt.kind === 'error') {
          setUnreadConvIds((prev) => {
            if (prev.has(evt.conversationId)) return prev
            const next = new Set(prev)
            next.add(evt.conversationId)
            return next
          })
        }
        return
      }
      if (evt.kind === 'system') {
        if (evt.modelLabel) {
          setConversations((prev) =>
            prev.map((c) => (c.id === evt.conversationId ? { ...c, modelLabel: evt.modelLabel! } : c))
          )
        }
        setMessages((prev) => {
          if (evt.sourceKind === 'request-context' && !evt.text) return prev
          if (prev.some((m) => m.id === evt.messageId)) return prev
          return [
            ...prev,
            {
              id: evt.messageId,
              conversationId: evt.conversationId,
              role: 'system',
              content: evt.text ?? '',
              thinking: null,
              toolCalls: [],
              status: 'done',
              createdAt: Date.now()
            }
          ]
        })
        return
      }
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === evt.messageId)
        if (idx >= 0) {
          const cur = prev[idx]
          const next = { ...cur }
          if (evt.blocks) {
            next.blocks = evt.blocks
          }
          if (evt.kind === 'delta' && evt.text !== undefined) {
            next.content = evt.text
            next.status = 'streaming'
          } else if (evt.kind === 'thinking' && evt.text !== undefined) {
            next.thinking = evt.text
            next.status = 'streaming'
          } else if ((evt.kind === 'tool_start' || evt.kind === 'tool_end') && evt.tool) {
            const tIdx = next.toolCalls.findIndex((t) => t.id === evt.tool!.id)
            next.toolCalls =
              tIdx >= 0
                ? next.toolCalls.map((t, i) => (i === tIdx ? evt.tool! : t))
                : [...next.toolCalls, evt.tool!]
          } else if (evt.kind === 'done' || evt.kind === 'error') {
            if (evt.text !== undefined) next.content = evt.text
            if (evt.startedAt !== undefined) next.startedAt = evt.startedAt
            if (evt.completedAt !== undefined) next.completedAt = evt.completedAt
            if (evt.stopReason !== undefined) next.stopReason = evt.stopReason
            if (evt.usage !== undefined) next.usage = evt.usage
            next.status = evt.kind === 'error' ? 'error' : 'done'
          }
          return prev.map((m, i) => (i === idx ? next : m))
        }
        return [
          ...prev,
          {
            id: evt.messageId,
            conversationId: evt.conversationId,
            role: 'assistant',
            content: evt.kind === 'delta' || evt.kind === 'done' || evt.kind === 'error' ? evt.text ?? '' : '',
            thinking: evt.kind === 'thinking' ? evt.text ?? '' : null,
            toolCalls: evt.tool ? [evt.tool] : [],
            ...(evt.blocks ? { blocks: evt.blocks } : {}),
            ...(evt.startedAt !== undefined ? { startedAt: evt.startedAt } : {}),
            ...(evt.completedAt !== undefined ? { completedAt: evt.completedAt } : {}),
            ...(evt.stopReason !== undefined ? { stopReason: evt.stopReason } : {}),
            ...(evt.usage !== undefined ? { usage: evt.usage } : {}),
            status: evt.kind === 'done' ? 'done' : evt.kind === 'error' ? 'error' : 'streaming',
            createdAt: Date.now()
          }
        ]
      })
    })
    return () => {
      offStatus()
      offStream()
    }
  }, [])

  useEffect(() => {
    if (!activeConvId) {
      setMessages([])
      return
    }
    setOpenTabIds((prev) => (prev.includes(activeConvId) ? prev : [...prev, activeConvId]))
    setUnreadConvIds((prev) => {
      if (!prev.has(activeConvId)) return prev
      const next = new Set(prev)
      next.delete(activeConvId)
      return next
    })
    let cancelled = false
    void window.pirtenApi
      .dshGetMessages(activeConvId)
      .then((loaded) => {
        if (!cancelled) setMessages(loaded)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [activeConvId])

  const lastMsgContentLen = messages.length > 0 ? messages[messages.length - 1].content.length : 0
  useEffect(() => {
    if (followingTailRef.current) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages.length, lastMsgContentLen])

  const handleChatScroll = () => {
    const el = chatScrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    followingTailRef.current = nearBottom
    setFollowingTail(nearBottom)
  }

  const scrollChatToBottom = () => {
    followingTailRef.current = true
    setFollowingTail(true)
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  const visibleMessages = useMemo(() => {
    const result: DshMessageItem[] = []
    let lastCompactAt = 0
    for (const m of messages) {
      if (m.role === 'system' && m.content.startsWith('[dsh-context:compact-checkpoint]')) {
        if (lastCompactAt > 0 && Math.abs(m.createdAt - lastCompactAt) < 15_000) {
          continue
        }
        lastCompactAt = m.createdAt
        result.push(m)
        continue
      }
      if (m.role !== 'user') {
        result.push(m)
        continue
      }
      const notice = classifySystemNotice(m)
      if (notice) {
        result.push(m)
        continue
      }
      const stripped = stripSystemReminders(m.content)
      result.push(stripped !== m.content ? { ...m, content: stripped } : m)
    }
    const sortKey = (m: DshMessageItem) =>
      m.role === 'assistant' && typeof m.completedAt === 'number' && m.completedAt > m.createdAt
        ? m.completedAt
        : m.createdAt
    return result
      .map((item, idx) => ({ item, idx, key: sortKey(item) }))
      .sort((a, b) => (a.key !== b.key ? a.key - b.key : a.idx - b.idx))
      .map((x) => x.item)
  }, [messages])

  // Layer 2 idle-DSH auto-wake via native JSON-RPC, routed to each task's originating conversation
  useEffect(() => {
    const flushWakeEvents = async () => {
      wakeTimerRef.current = null
      const batch = pendingWakeEventsRef.current.splice(0)
      if (batch.length === 0 || !autoWakeRef.current) return

      const groups = new Map<string, WorkerSettledEvent[]>()
      let fallbackConvId: string | null = null
      for (const evt of batch) {
        const knownConv =
          evt.conversationId && conversationsRef.current.some((c) => c.id === evt.conversationId)
            ? evt.conversationId
            : null
        let targetConvId = knownConv ?? activeConvIdRef.current ?? fallbackConvId
        if (!targetConvId) {
          const created = await window.pirtenApi.dshCreateConversation('子任务自动通知')
          targetConvId = created.id
          fallbackConvId = created.id
          setActiveConvId(created.id)
          setOpenTabIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]))
          void refreshConversations()
        }
        const list = groups.get(targetConvId) ?? []
        list.push(evt)
        groups.set(targetConvId, list)
      }

      for (const [targetConvId, group] of groups.entries()) {
        const lines = group.map((evt) => {
          const gateText = evt.qualityGateReady
            ? '门禁已达'
            : `门禁未达（用 ${evt.userTurns}/${MIN_USER_TURNS} · 助 ${evt.assistantAndToolTurns}/${MIN_SAFE_ASSISTANT_TURNS}）`
          const errSuffix = evt.errorMessage ? `，错误：${evt.errorMessage.slice(0, 120)}` : ''
          return `- ${evt.taskId}（${evt.title}）：状态 ${evt.status}，用户 ${evt.userTurns}/${MIN_USER_TURNS} · 助手 ${evt.assistantAndToolTurns}（${gateText}）${errSuffix}`
        })
        const prompt = `[Pirten 自动通知] 以下子任务已结束，请立即检查 Diff / 状态并处理：\n${lines.join('\n')}`
        const res = await window.pirtenApi.dshSendQuery({ conversationId: targetConvId, text: prompt })
        if (res.ok) {
          const convTitle =
            conversationsRef.current.find((c) => c.id === targetConvId)?.title ?? '对应对话'
          if (targetConvId === activeConvIdRef.current) {
            setMessages((prev) =>
              prev.some((m) => m.id === res.userMessage.id) ? prev : [...prev, res.userMessage]
            )
          } else {
            setOpenTabIds((prev) => (prev.includes(targetConvId) ? prev : [...prev, targetConvId]))
            setUnreadConvIds((prev) => {
              const next = new Set(prev)
              next.add(targetConvId)
              return next
            })
          }
          message.info(`已自动唤醒对话「${convTitle}」（${group.length} 个子任务已结束）。`)
        }
      }
    }

    const off = window.pirtenApi.onWorkerSettled((evt) => {
      if (!autoWakeRef.current) return
      const idx = pendingWakeEventsRef.current.findIndex((p) => p.taskId === evt.taskId)
      if (idx >= 0) pendingWakeEventsRef.current[idx] = evt
      else pendingWakeEventsRef.current.push(evt)
      if (wakeTimerRef.current) clearTimeout(wakeTimerRef.current)
      wakeTimerRef.current = setTimeout(() => {
        void flushWakeEvents()
      }, 3000)
    })

    return () => {
      off()
      if (wakeTimerRef.current) clearTimeout(wakeTimerRef.current)
    }
  }, [])

  // Subscribe to live session events when inspecting a worker
  useEffect(() => {
    if (!inspectTaskId) return
    inspectScrollPendingRef.current = true
    const off = window.pirtenApi.onSessionEvent((evt) => {
      if (evt.taskId !== inspectTaskId) return
      setInspectEvents((prev) => {
        if (prev.some((p) => p.id === evt.id)) return prev
        return [...prev, evt]
      })
    })
    return () => off()
  }, [inspectTaskId])

  useEffect(() => {
    if (!inspectTaskId || (inspectViewMode !== 'timeline' && inspectViewMode !== 'raw')) return
    const endEl = eventsEndRef.current
    if (!endEl) return
    const container = endEl.parentElement
    if (!container) return
    const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120
    if (inspectScrollPendingRef.current || nearBottom) {
      inspectScrollPendingRef.current = false
      endEl.scrollIntoView({ behavior: nearBottom ? 'smooth' : 'auto' })
    }
  }, [inspectEvents.length, inspectTaskId, inspectViewMode])

  const convById = useMemo(() => {
    const map = new Map<string, DshConversation>()
    for (const c of conversations) map.set(c.id, c)
    return map
  }, [conversations])

  const activeConv = useMemo(
    () => (activeConvId ? convById.get(activeConvId) ?? null : null),
    [convById, activeConvId]
  )
  const defaultProfile = useMemo(
    () => supervisorProfiles.find((p) => p.isDefault) ?? supervisorProfiles[0] ?? null,
    [supervisorProfiles]
  )

  const sessionById = useMemo(() => {
    const map = new Map<string, SessionRecord>()
    for (const s of sessions) map.set(s.id, s)
    return map
  }, [sessions])

  const accountById = useMemo(() => {
    const map = new Map<string, AccountRecord>()
    for (const a of accounts) map.set(a.id, a)
    return map
  }, [accounts])

  const { activeTasks } = useMemo(() => {
    const nowMs = Date.now()
    const sorted = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt)
    const active: TaskRecord[] = []
    for (const t of sorted) {
      if (isActiveTask(t, nowMs)) active.push(t)
    }
    return { activeTasks: active }
  }, [tasks])

  const tasksByConvId = useMemo(() => {
    const map = new Map<string, TaskRecord[]>()
    const sorted = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt)
    for (const t of sorted) {
      if (!t.conversationId) continue
      const list = map.get(t.conversationId) ?? []
      list.push(t)
      map.set(t.conversationId, list)
    }
    return map
  }, [tasks])

  const orphanTasks = useMemo(
    () =>
      [...tasks]
        .filter((t) => !t.conversationId || !convById.has(t.conversationId))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [tasks, convById]
  )

  const toggleConvTasks = (convId: string) => {
    setExpandedConvTasks((prev) => {
      const next = new Set(prev)
      if (next.has(convId)) next.delete(convId)
      else next.add(convId)
      return next
    })
  }

  const activeTaskCountByConv = useMemo(() => {
    const map = new Map<string, number>()
    for (const t of activeTasks) {
      if (!t.conversationId) continue
      map.set(t.conversationId, (map.get(t.conversationId) ?? 0) + 1)
    }
    return map
  }, [activeTasks])

  const runningConvIdSet = useMemo(
    () => new Set(dshState.runningConversationIds ?? []),
    [dshState.runningConversationIds]
  )

  const filteredHistoryConvs = useMemo(() => {
    const q = historySearch.trim().toLowerCase()
    return [...conversations]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((c) => {
        if (historyFilter === 'active') {
          const isRunning = runningConvIdSet.has(c.id)
          const workerCount = activeTaskCountByConv.get(c.id) ?? 0
          if (!isRunning && workerCount === 0) return false
        }
        if (!q) return true
        const folder = getFolderDisplayName(c.workspaceDir, settings.defaultWorkspaceDir)
        return (
          c.title.toLowerCase().includes(q) ||
          folder.name.toLowerCase().includes(q) ||
          folder.fullPath.toLowerCase().includes(q)
        )
      })
  }, [conversations, historyFilter, historySearch, runningConvIdSet, activeTaskCountByConv, settings.defaultWorkspaceDir])

  const folderGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string
        name: string
        fullPath: string
        items: DshConversation[]
        latestAt: number
        runningCount: number
        workerCount: number
      }
    >()
    for (const c of filteredHistoryConvs) {
      const folder = getFolderDisplayName(c.workspaceDir, settings.defaultWorkspaceDir)
      const isRunning = runningConvIdSet.has(c.id)
      const workerCount = activeTaskCountByConv.get(c.id) ?? 0
      let group = map.get(folder.key)
      if (!group) {
        group = {
          key: folder.key,
          name: folder.name,
          fullPath: folder.fullPath,
          items: [],
          latestAt: 0,
          runningCount: 0,
          workerCount: 0
        }
        map.set(folder.key, group)
      }
      group.items.push(c)
      if (c.updatedAt > group.latestAt) group.latestAt = c.updatedAt
      if (isRunning) group.runningCount += 1
      group.workerCount += workerCount
    }
    return Array.from(map.values()).sort((a, b) => b.latestAt - a.latestAt)
  }, [filteredHistoryConvs, runningConvIdSet, activeTaskCountByConv, settings.defaultWorkspaceDir])

  const displayedTabIds = useMemo(() => {
    const seen = new Set<string>()
    const result: string[] = []
    const push = (id: string | null | undefined, respectClosed = false) => {
      if (!id || seen.has(id) || !convById.has(id)) return
      if (respectClosed && closedTabIds.has(id)) return
      seen.add(id)
      result.push(id)
    }
    for (const id of openTabIds) push(id)
    for (const id of dshState.runningConversationIds ?? []) push(id, true)
    for (const id of activeTaskCountByConv.keys()) push(id, true)
    push(activeConvId)
    return result
  }, [openTabIds, closedTabIds, dshState.runningConversationIds, activeTaskCountByConv, activeConvId, convById])

  const visibleTasks = activeTasks
  const inspectTask = useMemo(
    () => (inspectTaskId ? tasks.find((t) => t.id === inspectTaskId) ?? null : null),
    [inspectTaskId, tasks]
  )
  const inspectSession = inspectTask?.currentSessionId
    ? sessionById.get(inspectTask.currentSessionId) ?? null
    : null
  const inspectAccount = inspectTask?.assignedAccountId
    ? accountById.get(inspectTask.assignedAccountId) ?? null
    : null
  const timelineBlocks = useMemo(() => buildTimelineBlocks(inspectEvents), [inspectEvents])

  const handleSelectConversation = (convId: string) => {
    setActiveConvId(convId)
    setClosedTabIds((prev) => {
      if (!prev.has(convId)) return prev
      const next = new Set(prev)
      next.delete(convId)
      return next
    })
    setOpenTabIds((prev) => (prev.includes(convId) ? prev : [...prev, convId]))
    setUnreadConvIds((prev) => {
      if (!prev.has(convId)) return prev
      const next = new Set(prev)
      next.delete(convId)
      return next
    })
  }

  const handleCloseTab = (convId: string) => {
    if (runningConvIdSet.has(convId)) return
    const nextTabs = displayedTabIds.filter((id) => id !== convId)
    setClosedTabIds((prev) => {
      const next = new Set(prev)
      next.add(convId)
      return next
    })
    setOpenTabIds((prev) => prev.filter((id) => id !== convId))
    if (activeConvId === convId) {
      setActiveConvId(nextTabs[nextTabs.length - 1] ?? null)
    }
  }

  const handleRenameConversation = (conv: DshConversation) => {
    let draft = conv.title
    Modal.confirm({
      title: '重命名对话',
      content: (
        <Input
          autoFocus
          defaultValue={conv.title}
          maxLength={60}
          placeholder="输入新对话标题"
          onChange={(e) => {
            draft = e.target.value
          }}
        />
      ),
      okText: '保存',
      cancelText: '取消',
      onOk: async () => {
        const nextTitle = draft.trim()
        if (!nextTitle) {
          message.warning('标题不能为空')
          return
        }
        try {
          await window.pirtenApi.dshRenameConversation({
            conversationId: conv.id,
            title: nextTitle
          })
          await refreshConversations()
          message.success('已重命名对话')
        } catch (err) {
          message.error(`重命名失败：${err instanceof Error ? err.message : String(err)}`)
        }
      }
    })
  }

  const handleDeleteConversation = (conv: DshConversation) => {
    const isRunning = runningConvIdSet.has(conv.id)
    const activeCount = activeTaskCountByConv.get(conv.id) ?? 0
    const performDelete = () => {
      void window.pirtenApi.dshDeleteConversation(conv.id).then(() => {
        setOpenTabIds((prev) => prev.filter((id) => id !== conv.id))
        setUnreadConvIds((prev) => {
          if (!prev.has(conv.id)) return prev
          const next = new Set(prev)
          next.delete(conv.id)
          return next
        })
        if (activeConvId === conv.id) {
          const fallback = displayedTabIds.find((id) => id !== conv.id) ?? null
          setActiveConvId(fallback)
        }
        void refreshConversations()
      })
    }
    const openConfirm = (rescuableCount: number) => {
      if (isRunning || activeCount > 0 || rescuableCount > 0) {
        Modal.confirm({
          title: rescuableCount > 0 ? '删除前提醒：存在可补救的未通过会话' : '确认删除该对话？',
          content: [
            rescuableCount > 0
              ? `该对话下有 ${rescuableCount} 条处于 24 小时冷静期内、仍可「一键补救」的未通过会话！删除对话不会自动补救，建议先前往「质量与补救」处理后再删除。`
              : '',
            isRunning ? '该对话当前正在运行中。' : '',
            activeCount > 0 ? `该对话关联了 ${activeCount} 个活跃子任务（删除后子任务记录会保留并标记为「原对话已删除」）。` : ''
          ]
            .filter(Boolean)
            .join(' '),
          okText: '确认删除',
          okButtonProps: { danger: true },
          cancelText: '取消',
          onOk: performDelete
        })
        return
      }
      performDelete()
    }
    void window.pirtenApi
      .getRescuableSummary()
      .then((summary) => openConfirm(summary.byConversationId[conv.id] ?? 0))
      .catch(() => openConfirm(0))
  }

  const handleNewChat = async (workspaceDir?: string | null) => {
    const fallbackDir =
      settings.rememberLastWorkspace !== false && settings.lastWorkspaceDir?.trim()
        ? settings.lastWorkspaceDir.trim()
        : ''
    const normalizedDir = (workspaceDir ?? '').trim() || fallbackDir
    const conv = await window.pirtenApi.dshCreateConversation(
      normalizedDir ? { title: '新对话', workspaceDir: normalizedDir } : '新对话'
    )
    if (normalizedDir && settings.rememberLastWorkspace !== false) {
      void window.pirtenApi.updateSettings({ lastWorkspaceDir: normalizedDir })
    }
    setActiveConvId(conv.id)
    setOpenTabIds((prev) => (prev.includes(conv.id) ? prev : [...prev, conv.id]))
    setMessages([])
    setDraftByConv((prev) => ({ ...prev, [conv.id]: '' }))
    setAttachmentsByConv((prev) => ({ ...prev, [conv.id]: [] }))
    await refreshConversations()
  }

  const handleMoveConversationFolder = async (conv: DshConversation) => {
    const dir = await window.pirtenApi.pickDirectory()
    if (!dir) return
    try {
      const updated = await window.pirtenApi.dshSetWorkspace({
        conversationId: conv.id,
        workspaceDir: dir
      })
      setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
      message.success(`已移至文件夹：${getFolderDisplayName(updated.workspaceDir).name}`)
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    }
  }

  const isConvRunning = useMemo(() => {
    if (!activeConvId) return false
    if ((dshState.runningConversationIds ?? []).includes(activeConvId)) return true
    return messages.some((m) => m.role === 'assistant' && m.status === 'streaming')
  }, [activeConvId, dshState.runningConversationIds, messages])

  const activeRunStartTime = useMemo(() => {
    if (!activeConvId || !isConvRunning) return undefined
    const fromState = dshState.runningStartedAt?.[activeConvId]
    if (typeof fromState === 'number' && Number.isFinite(fromState)) return fromState
    const streamingMsg = [...messages].reverse().find((m) => m.role === 'assistant' && m.status === 'streaming')
    return streamingMsg?.startedAt ?? streamingMsg?.createdAt
  }, [activeConvId, isConvRunning, dshState.runningStartedAt, messages])

  const activeQueue = activeConvId ? queuedByConv[activeConvId] ?? [] : []
  const activeQueuePaused = activeConvId ? Boolean(queuePausedByConv[activeConvId]) : false
  const activeQueueExpanded = activeConvId ? Boolean(queueExpandedByConv[activeConvId]) : false
  const composerEmpty = composerText.trim().length === 0 && attachments.length === 0

  // DSH InputBar primary action state machine
  const primaryStops = isConvRunning && !sending && composerEmpty
  const primaryResumesQueue =
    !isConvRunning && !sending && !aborting && composerEmpty && activeQueue.length > 0 && activeQueuePaused

  const handleSend = async (
    overrideText?: string,
    overrideFilePaths?: string[],
    targetConvIdOverride?: string
  ) => {
    const text = (overrideText ?? composerText).trim()
    const filePaths = overrideFilePaths ?? attachments
    if (!text && filePaths.length === 0) return

    const targetId = targetConvIdOverride ?? activeConvId

    // DSH-style queue when target conversation is running (only for interactive user sends)
    if (overrideText === undefined && isConvRunning && targetId) {
      setQueuedByConv((prev) => ({
        ...prev,
        [targetId]: [
          ...(prev[targetId] ?? []),
          { id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text, filePaths: [...filePaths] }
        ]
      }))
      setDraftByConv((prev) => ({ ...prev, [targetId]: '' }))
      setAttachmentsByConv((prev) => ({ ...prev, [targetId]: [] }))
      message.info('已加入发送队列，当前轮次结束后自动发送。')
      return
    }

    let convId = targetId
    if (!convId) {
      const created = await window.pirtenApi.dshCreateConversation(text.slice(0, 32) || '新对话')
      convId = created.id
      setActiveConvId(created.id)
      setOpenTabIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]))
      setDraftByConv((prev) => ({ ...prev, __new__: '' }))
      setAttachmentsByConv((prev) => ({ ...prev, __new__: [] }))
    }

    setSendingByConv((prev) => ({ ...prev, [convId!]: true }))
    try {
      const res = await window.pirtenApi.dshSendQuery({
        conversationId: convId,
        text,
        filePaths
      })
      if (overrideText === undefined) {
        setDraftByConv((prev) => ({ ...prev, [convId!]: '' }))
        setAttachmentsByConv((prev) => ({ ...prev, [convId!]: [] }))
        setQueuePausedByConv((prev) => (prev[convId!] ? { ...prev, [convId!]: false } : prev))
      }
      if (activeConvIdRef.current === convId) {
        setMessages((prev) =>
          prev.some((m) => m.id === res.userMessage.id) ? prev : [...prev, res.userMessage]
        )
        followingTailRef.current = true
        setFollowingTail(true)
      }
      await refreshConversations()
      if (!res.ok && res.error) {
        message.error(res.error)
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSendingByConv((prev) => ({ ...prev, [convId!]: false }))
    }
  }

  const handleAbort = async () => {
    if (!activeConvId || aborting) return
    const targetConvId = activeConvId
    const now = Date.now()
    setAbortingByConv((prev) => ({ ...prev, [targetConvId]: true }))

    // Optimistically clear local running state & streaming messages so the Stop button
    // immediately turns back into Send (or Resume Queue) after a single click.
    if ((queuedByConv[targetConvId]?.length ?? 0) > 0) {
      setQueuePausedByConv((prev) => ({ ...prev, [targetConvId]: true }))
    }
    setDshState((prev) => ({
      ...prev,
      runningConversationIds: (prev.runningConversationIds ?? []).filter((id) => id !== targetConvId)
    }))
    if (activeConvIdRef.current === targetConvId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.role === 'assistant' && m.status === 'streaming'
            ? { ...m, status: 'done', completedAt: m.completedAt ?? now, stopReason: m.stopReason ?? 'aborted' }
            : m
        )
      )
    }

    try {
      const res = await window.pirtenApi.dshAbort(targetConvId)
      if (!res.ok && res.error) {
        message.error(res.error)
      } else {
        message.info('已停止当前调度轮次。')
      }
      const nextStatus = await window.pirtenApi.dshGetStatus().catch(() => null)
      if (nextStatus) setDshState(nextStatus)
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    } finally {
      setAbortingByConv((prev) => ({ ...prev, [targetConvId]: false }))
    }
  }

  // Automatically flush queued user messages for ANY idle conversation (foreground or background)
  useEffect(() => {
    const runningSet = new Set(dshState.runningConversationIds ?? [])
    for (const [cid, queue] of Object.entries(queuedByConv)) {
      if (!queue || queue.length === 0) continue
      if (runningSet.has(cid) || sendingByConv[cid] || abortingByConv[cid] || queuePausedByConv[cid]) {
        continue
      }
      const [nextItem, ...rest] = queue
      setQueuedByConv((prev) => ({ ...prev, [cid]: rest }))
      void handleSend(nextItem.text, nextItem.filePaths, cid)
      break
    }
  }, [dshState.runningConversationIds, sendingByConv, abortingByConv, queuePausedByConv, queuedByConv])

  const handlePickFiles = async () => {
    setPlusOpen(false)
    const files = await window.pirtenApi.pickFiles()
    if (files.length > 0) {
      setAttachments((prev) => Array.from(new Set([...prev, ...files])))
    }
  }

  const handleSearch = async (q: string) => {
    setSearchQuery(q)
    const found = await window.pirtenApi.dshListConversations(q).catch(() => [])
    setSearchResults(found)
  }

  const handleDshRestart = async () => {
    const runningCount = dshState.runningConversationIds?.length ?? 0
    const doRestart = async () => {
      setBusyDsh(true)
      try {
        const next = await window.pirtenApi.dshRestart()
        setDshState(next)
        message.info('正在重启原生 DSH SDK 引擎…')
      } finally {
        setBusyDsh(false)
      }
    }
    if (runningCount > 0) {
      Modal.confirm({
        title: '确认重启 DSH 引擎？',
        content: `当前有 ${runningCount} 个对话正在运行中，重启会中断它们当前的输出轮次。`,
        okText: '确认重启',
        okButtonProps: { danger: true },
        cancelText: '取消',
        onOk: doRestart
      })
      return
    }
    await doRestart()
  }

  const refreshInspectDiff = async (task: TaskRecord) => {
    if (!task.worktreePath || !task.branchName) return
    setRefreshingDiff(true)
    try {
      const diff = await window.pirtenApi.getTaskDiff(task.id).catch(() => null)
      setInspectDiff(diff)
    } finally {
      setRefreshingDiff(false)
    }
  }

  const openInspect = async (task: TaskRecord) => {
    setInspectTaskId(task.id)
    setInspectEvents([])
    setInspectDiff(null)
    setFollowupText('')
    setInspectViewMode('timeline')
    setExpandedToolGroups(new Set())
    setExpandedPrompts(new Set())
    if (task.currentSessionId) {
      const evts = await window.pirtenApi.getSessionEvents(task.currentSessionId).catch(() => [])
      setInspectEvents(evts)
    }
    if (task.worktreePath && task.branchName) {
      void refreshInspectDiff(task)
    }
  }

  const handleSendFollowup = async () => {
    if (!inspectTask || !followupText.trim()) return
    setSendingFollowup(true)
    try {
      await window.pirtenApi.sendFollowup(inspectTask.id, followupText.trim())
      setFollowupText('')
      message.success('已向该子任务原会话发送追加指令。')
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSendingFollowup(false)
    }
  }

  const dshMeta = DSH_STATUS_META[dshState.status]

  // Only kept items: 文件(file) / 目标(goal) / 计划(plan) / 压缩(compact)
  const plusMenuContent = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 220 }}>
      <Button type="text" style={{ justifyContent: 'flex-start' }} icon={<FilePlus size={14} />} onClick={() => void handlePickFiles()}>
        文件 <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 'auto' }}>file</span>
      </Button>
      <Button
        type="text"
        style={{ justifyContent: 'flex-start' }}
        icon={<Target size={14} />}
        onClick={() => {
          setPlusOpen(false)
          setComposerText((prev) => `/goal ${prev}`)
        }}
      >
        目标 <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 'auto' }}>goal</span>
      </Button>
      <Button
        type="text"
        style={{ justifyContent: 'flex-start' }}
        icon={<ListChecks size={14} />}
        onClick={() => {
          setPlusOpen(false)
          setComposerText((prev) => `/plan ${prev}`)
        }}
      >
        计划 <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 'auto' }}>plan</span>
      </Button>
      <Button
        type="text"
        style={{ justifyContent: 'flex-start' }}
        icon={<Minimize2 size={14} />}
        onClick={() => {
          setPlusOpen(false)
          void handleSend('/compact')
        }}
      >
        压缩 <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 'auto' }}>compact</span>
      </Button>
    </div>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', overflow: 'hidden' }}>
      {/* Slim native toolbar */}
      <div className="workspace-toolbar">
        <Space size={6} wrap>
          <Tag color={dshMeta.color} style={{ margin: 0 }}>
            DSH · {dshMeta.label}
          </Tag>
          {dshState.mcpPort && (
            <Tooltip title="内置 pirten-mcp 已挂载到隔离 DSH SDK 引擎">
              <Tag color="purple" className="tabular" style={{ margin: 0 }}>
                MCP :{dshState.mcpPort}
              </Tag>
            </Tooltip>
          )}
          <Tooltip title="当前子 Agent 默认模型（可在左侧「可用模型」切换）">
            <Tag color="geekblue" className="mono" style={{ margin: 0 }}>
              {settings.defaultWorkerModel || 'gpt-6.3-astra'}
            </Tag>
          </Tooltip>
          <Button size="small" icon={<Plus size={12} />} onClick={() => void handleNewChat()}>
            新建聊天
          </Button>
          <Button
            size="small"
            icon={<History size={12} />}
            onClick={() => {
              void refreshConversations()
              setHistoryOpen(true)
            }}
          >
            所有聊天
          </Button>
          <Button
            size="small"
            icon={<Search size={12} />}
            onClick={() => {
              void handleSearch('')
              setSearchOpen(true)
            }}
          >
            搜索
          </Button>
        </Space>

        <Space size={6}>
          <Tooltip title="子任务结束且调度空闲时，通过原生 SDK JSON-RPC 自动发送通知唤醒">
            <Button
              size="small"
              type={autoWakeDsh ? 'default' : 'dashed'}
              icon={autoWakeDsh ? <Bell size={12} style={{ color: '#4ade80' }} /> : <BellOff size={12} />}
              onClick={() => setAutoWakeDsh((v) => !v)}
            >
              自动唤醒
            </Button>
          </Tooltip>
          <Button
            size="small"
            icon={<RefreshCw size={12} />}
            loading={busyDsh}
            onClick={() => void handleDshRestart()}
          >
            重启引擎
          </Button>
          <Button
            size="small"
            type={drawerOpen ? 'primary' : 'default'}
            ghost={drawerOpen}
            icon={drawerOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            子任务 {activeTasks.length > 0 ? `(${activeTasks.length})` : ''}
          </Button>
        </Space>
      </div>

      {/* Main split body: 100% Native Chat Workbench + Right Worker Monitor */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            background: '#09090b',
            overflow: 'hidden'
          }}
        >
          {/* Engine status warning if needed */}
          {dshState.status !== 'running' && (
            <div
              style={{
                padding: '10px 18px',
                borderBottom: '1px solid var(--border-subtle)',
                background: 'rgba(99,102,241,0.06)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                fontSize: 12.5
              }}
            >
              <Space size={8}>
                <Activity size={14} color="#818cf8" />
                <span>
                  {dshState.status === 'starting' && '正在启动纯净隔离的 DSH SDK 引擎…'}
                  {dshState.status === 'not_installed' && '本机尚未安装 DSH CLI'}
                  {dshState.status === 'error' && `引擎异常：${dshState.error ?? '未知错误'}`}
                  {dshState.status === 'stopped' && '引擎尚未启动'}
                </span>
              </Space>
              <Space size={6}>
                {dshState.status === 'not_installed' && onOpenOnboarding && (
                  <Button size="small" type="primary" icon={<Sparkles size={12} />} onClick={onOpenOnboarding}>
                    一键安装 DSH
                  </Button>
                )}
                <Button size="small" loading={busyDsh} onClick={() => void handleDshRestart()}>
                  启动 / 重试
                </Button>
              </Space>
            </div>
          )}

          {/* Multi-conversation tab bar + active workspace/model controls */}
          <div className="dsh-tab-bar">
            <div className="dsh-tab-strip">
              {displayedTabIds.map((id) => {
                const conv = convById.get(id)
                if (!conv) return null
                const isTabActive = id === activeConvId
                const isTabRunning = runningConvIdSet.has(id)
                const isTabUnread = unreadConvIds.has(id) && !isTabActive
                const tabWorkerCount = activeTaskCountByConv.get(id) ?? 0
                const canClose = !isTabRunning && displayedTabIds.length > 1
                return (
                  <div
                    key={id}
                    className={`dsh-tab-item${isTabActive ? ' active' : ''}`}
                    onClick={() => handleSelectConversation(id)}
                    title={conv.title}
                  >
                    {isTabRunning ? (
                      <Loader2 size={11} className="spin-icon" color="#60a5fa" style={{ flexShrink: 0 }} />
                    ) : isTabUnread ? (
                      <span className="dsh-tab-unread" />
                    ) : null}
                    <span className="dsh-tab-title">{conv.title}</span>
                    {tabWorkerCount > 0 && (
                      <span className="dsh-tab-badge tabular">{tabWorkerCount}</span>
                    )}
                    {canClose && (
                      <button
                        type="button"
                        className="dsh-tab-close"
                        aria-label={`关闭标签 ${conv.title}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          handleCloseTab(id)
                        }}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                )
              })}
              <Tooltip title="新建并行对话">
                <button
                  type="button"
                  className="dsh-tab-add"
                  aria-label="新建并行对话"
                  onClick={() => void handleNewChat()}
                >
                  <Plus size={13} />
                </button>
              </Tooltip>
            </div>

            {activeConv && (
              <div className="dsh-tab-meta">
                <Tooltip title={`点击切换当前会话工作目录：${activeConv.workspaceDir || settings.defaultWorkspaceDir || '默认工作区'}`}>
                  <Button
                    size="small"
                    type="text"
                    icon={<FolderOpen size={12} />}
                    style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 11.5 }}
                    onClick={() => {
                      void window.pirtenApi.pickDirectory().then((dir) => {
                        if (!dir || !activeConvId) return
                        void window.pirtenApi
                          .dshSetWorkspace({ conversationId: activeConvId, workspaceDir: dir })
                          .then((updated) => {
                            setConversations((prev) =>
                              prev.map((c) => (c.id === updated.id ? updated : c))
                            )
                            message.success(`当前会话工作区已切换为：${updated.workspaceDir}`)
                          })
                          .catch((err) => {
                            message.error(err instanceof Error ? err.message : String(err))
                          })
                      })
                    }}
                  >
                    <span className="mono">
                      {(activeConv.workspaceDir || settings.defaultWorkspaceDir || '默认工作区')
                        .split(/[\\/]/)
                        .filter(Boolean)
                        .slice(-2)
                        .join('/')}
                    </span>
                  </Button>
                </Tooltip>
                {activeConv.modelLabel && (
                  <Tag style={{ margin: 0, fontSize: 10.5 }} className="mono">
                    {activeConv.modelLabel}
                  </Tag>
                )}
              </div>
            )}
          </div>

          {/* Native message stream */}
          <div className="dsh-chat-scroll-wrap">
            <div
              ref={chatScrollRef}
              onScroll={handleChatScroll}
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: '20px 28px',
                display: 'flex',
                flexDirection: 'column',
                gap: 14
              }}
            >
              {visibleMessages.length === 0 ? (
                <div style={{ margin: 'auto', textAlign: 'center', maxWidth: 560, width: '100%' }}>
                  <Sparkles size={28} color="#818cf8" style={{ opacity: 0.9, marginBottom: 10 }} />
                  <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>
                    Pirten 原生多 Agent 工作台
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.65 }}>
                    直接描述你想开发的项目路径与目标，主调度引擎（DSH SDK）会自动拆解、派发给官方 Codex / Gemini CLI 并发执行，完工毫秒级唤醒验收与合并。
                  </div>

                  {(accounts.length === 0 || supervisorProfiles.length === 0) && !setupBannerDismissed && (
                    <div
                      className="panel-surface"
                      style={{
                        marginTop: 18,
                        textAlign: 'left',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                        padding: '14px 16px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <strong style={{ fontSize: 13.5 }}>快速上手清单（配齐即可开跑）</strong>
                        <Button size="small" type="text" onClick={() => setSetupBannerDismissed(true)}>
                          暂不提示
                        </Button>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <Space size={8}>
                            <CheckCircle2 size={15} color={accounts.length > 0 ? '#22c55e' : '#6b7280'} />
                            <span style={{ fontSize: 12.5 }}>
                              <strong>1. 接入 Pirten 账号池</strong>（免费写代码主力）
                            </span>
                          </Space>
                          <Button
                            size="small"
                            type={accounts.length > 0 ? 'default' : 'primary'}
                            onClick={() => onNavigateTab?.('accounts')}
                          >
                            {accounts.length > 0 ? `已接入 ${accounts.length} 个` : '去登录接入'}
                          </Button>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <Space size={8}>
                            <CheckCircle2 size={15} color={supervisorProfiles.length > 0 ? '#22c55e' : '#6b7280'} />
                            <span style={{ fontSize: 12.5 }}>
                              <strong>2. 配置调度 Agent</strong>（拆任务与验收大脑，自有模型或 Magpie）
                            </span>
                          </Space>
                          <Button
                            size="small"
                            type={supervisorProfiles.length > 0 ? 'default' : 'primary'}
                            onClick={() => onNavigateTab?.('supervisor')}
                          >
                            {supervisorProfiles.length > 0 ? `已配置 ${supervisorProfiles.length} 个` : '去配置模型'}
                          </Button>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <Space size={8}>
                            <CheckCircle2 size={15} color="#6b7280" />
                            <span style={{ fontSize: 12.5 }}>
                              <strong>3. 发出第一个开发目标</strong>
                            </span>
                          </Space>
                          <Space size={6}>
                            <Button
                              size="small"
                              onClick={() => setComposerText('帮我检查当前工作区目录结构并规划下一步开发任务。')}
                            >
                              填入示例
                            </Button>
                          </Space>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                visibleMessages.map((msg, msgIdx) => {
                  const notice = classifySystemNotice(msg)
                  if (notice) {
                    const isOpen = expandedSystemNotices.has(msg.id)
                    const toggle = () => {
                      setExpandedSystemNotices((prev) => {
                        const next = new Set(prev)
                        if (next.has(msg.id)) next.delete(msg.id)
                        else next.add(msg.id)
                        return next
                      })
                    }
                    if (notice.kind === 'compact') {
                      return (
                        <div key={msg.id} className="dsh-compact-wrap">
                          <div className="dsh-compact-divider">
                            <span className="dsh-compact-rule" />
                            <button type="button" className="dsh-compact-pill" onClick={toggle}>
                              <Minimize2 size={11} />
                              <span>{notice.label}</span>
                              {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                            </button>
                            <span className="dsh-compact-rule" />
                          </div>
                          {isOpen && (
                            <div className="dsh-system-body">
                              <div className="md-body">
                                <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                                  {notice.body}
                                </ReactMarkdown>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    }
                    return (
                      <div key={msg.id} className="dsh-system-wrap">
                        <button type="button" className="dsh-system-line" onClick={toggle}>
                          <span className="dsh-system-dot" />
                          <span className="dsh-system-label">{notice.label}</span>
                          {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        </button>
                        {isOpen && (
                          <pre className="dsh-system-body dsh-system-pre">{notice.body}</pre>
                        )}
                      </div>
                    )
                  }

                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="dsh-msg-user-wrap">
                        <div className="wt-user-bubble" style={{ maxWidth: '78%' }}>
                          {msg.content}
                        </div>
                        <MessageActionsRow
                          text={msg.content}
                          time={msg.createdAt}
                          clock="start"
                          calendarDay={calendarDay}
                        />
                      </div>
                    )
                  }

                  const renderToolGroupCard = (groupKey: string, tools: DshToolCallItem[]) => {
                    const hasRunning = tools.some((t) => t.status === 'running')
                    const isOpen = hasRunning || expandedChatTools.has(groupKey)
                    const latestName = tools[tools.length - 1]?.name ?? ''
                    return (
                      <div key={groupKey} className="wt-tool-group">
                        <button
                          type="button"
                          className="wt-tool-group-header"
                          onClick={() => {
                            setExpandedChatTools((prev) => {
                              const next = new Set(prev)
                              if (next.has(groupKey)) next.delete(groupKey)
                              else next.add(groupKey)
                              return next
                            })
                          }}
                        >
                          <span className="wt-tool-group-title">
                            {hasRunning ? (
                              <Loader2 size={12} className="spin-icon" color="#818cf8" />
                            ) : (
                              <Wrench size={12} color="#34d399" />
                            )}
                            <span style={{ fontWeight: 500, color: 'var(--text)' }}>
                              {hasRunning ? `正在执行工具（${tools.length}）` : `执行了 ${tools.length} 项工具`}
                            </span>
                            {!isOpen && latestName && (
                              <span className="wt-tool-group-preview">{latestName}</span>
                            )}
                          </span>
                          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>
                        {isOpen && (
                          <div className="wt-tool-list">
                            {tools.map((tc) => {
                              const detailKey = `${groupKey}:${tc.id}`
                              const detailOpen = expandedChatToolDetails.has(detailKey)
                              const parsed = parseToolDetail(tc.detail)
                              const hasDetail = Boolean(parsed.args || parsed.result)
                              return (
                                <div key={tc.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  <button
                                    type="button"
                                    className="wt-tool-row is-clickable"
                                    onClick={() => {
                                      setExpandedChatToolDetails((prev) => {
                                        const next = new Set(prev)
                                        if (next.has(detailKey)) next.delete(detailKey)
                                        else next.add(detailKey)
                                        return next
                                      })
                                    }}
                                  >
                                    {tc.status === 'running' ? (
                                      <Loader2 size={11} className="spin-icon" color="#818cf8" />
                                    ) : tc.status === 'error' ? (
                                      <AlertCircle size={11} color="#f87171" />
                                    ) : (
                                      <CheckCircle2 size={11} color="#4ade80" />
                                    )}
                                    <span style={{ flex: 1, textAlign: 'left' }}>{tc.name}</span>
                                    {detailOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                  </button>
                                  {detailOpen && (
                                    <div className="wt-tool-detail-box">
                                      {hasDetail ? (
                                        <>
                                          {parsed.args && (
                                            <div className="wt-tool-detail-section">
                                              <div className="wt-tool-detail-label">参数</div>
                                              <pre className="wt-tool-detail-pre">{parsed.args}</pre>
                                            </div>
                                          )}
                                          {parsed.result && (
                                            <div className="wt-tool-detail-section">
                                              <div className="wt-tool-detail-label">返回结果</div>
                                              <pre className="wt-tool-detail-pre">{parsed.result}</pre>
                                            </div>
                                          )}
                                        </>
                                      ) : (
                                        <div className="wt-tool-detail-empty">暂无参数或返回详情</div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  }

                  const renderThinkingCard = (thinkKey: string, thinkText: string, streaming: boolean) => {
                    const isOpen = expandedThinking.has(thinkKey)
                    const preview = !isOpen ? getReasoningPreview(thinkText, streaming) : ''
                    return (
                      <div key={thinkKey} className="wt-tool-group">
                        <button
                          type="button"
                          className="wt-tool-group-header"
                          onClick={() => {
                            setExpandedThinking((prev) => {
                              const next = new Set(prev)
                              if (next.has(thinkKey)) next.delete(thinkKey)
                              else next.add(thinkKey)
                              return next
                            })
                          }}
                        >
                          <span className="wt-tool-group-title" style={{ minWidth: 0, overflow: 'hidden' }}>
                            <Sparkles size={12} color="#a5b4fc" style={{ flexShrink: 0 }} />
                            <span style={{ flexShrink: 0 }}>思考</span>
                            {preview && (
                              <>
                                <span style={{ opacity: 0.4 }}>·</span>
                                <span className="dsh-reason-preview">{preview}</span>
                              </>
                            )}
                          </span>
                          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>
                        {isOpen && (
                          <div
                            style={{
                              padding: '8px 10px',
                              fontSize: 11.5,
                              color: 'var(--text-muted)',
                              borderTop: '1px solid var(--border-subtle)',
                              lineHeight: 1.55
                            }}
                          >
                            <div className="md-body">
                              <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                                {thinkText}
                              </ReactMarkdown>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  }

                  const isStreaming = msg.status === 'streaming'
                  const isLastAssistant = msgIdx === visibleMessages.length - 1
                  const hasOrderedBlocks = Boolean(msg.blocks && msg.blocks.length > 0)
                  const processToolCount = hasOrderedBlocks
                    ? msg.blocks!.reduce((sum, b) => sum + (b.type === 'tool_group' ? b.tools.length : 0), 0)
                    : msg.toolCalls.length
                  const hasThinking = hasOrderedBlocks
                    ? msg.blocks!.some((b) => b.type === 'thinking')
                    : Boolean(msg.thinking)
                  const hasProcess = hasThinking || processToolCount > 0
                  const stopped = msg.stopReason === 'aborted'
                  const failed = msg.stopReason === 'error' || msg.status === 'error'
                  const elapsedMs =
                    typeof msg.startedAt === 'number' && typeof msg.completedAt === 'number'
                      ? Math.max(1000, msg.completedAt - msg.startedAt)
                      : undefined
                  const durationParts =
                    elapsedMs !== undefined && !stopped && !failed ? formatRunDuration(elapsedMs) : undefined
                  const showTurnHeader = !isStreaming && (hasProcess || stopped || failed || durationParts !== undefined)
                  const processOpen = isStreaming || expandedTurnProcess.has(msg.id)
                  const toggleProcess = () => {
                    if (!hasProcess) return
                    setExpandedTurnProcess((prev) => {
                      const next = new Set(prev)
                      if (next.has(msg.id)) next.delete(msg.id)
                      else next.add(msg.id)
                      return next
                    })
                  }

                  const lastTextBlockIdx = hasOrderedBlocks
                    ? msg.blocks!.reduce((acc, b, i) => (b.type === 'text' ? i : acc), -1)
                    : -1

                  const renderTurnProcessHeader = () => {
                    if (!showTurnHeader) return null
                    const label = stopped
                      ? '已停止'
                      : failed
                        ? '处理失败'
                        : durationParts
                          ? '已完成，用时 '
                          : '已完成'
                    return (
                      <button
                        type="button"
                        className="dsh-turn-process-btn"
                        disabled={!hasProcess}
                        aria-expanded={hasProcess ? processOpen : undefined}
                        onClick={toggleProcess}
                      >
                        <span>
                          {label}
                          {durationParts?.map((p, i) => (
                            <span key={i} className={p.numeric ? 'dsh-duration-num' : undefined}>
                              {p.text}
                            </span>
                          ))}
                          {processToolCount > 0 && (
                            <span style={{ color: 'var(--text-muted)' }}> · {processToolCount} 次工具调用</span>
                          )}
                        </span>
                        {hasProcess && (processOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
                      </button>
                    )
                  }

                  const renderAssistantBody = () => {
                    if (hasOrderedBlocks) {
                      return msg.blocks!.map((blk, i) => {
                        const isProcessBlk =
                          blk.type === 'thinking' ||
                          blk.type === 'tool_group' ||
                          (blk.type === 'text' && lastTextBlockIdx >= 0 && i !== lastTextBlockIdx)
                        if (showTurnHeader && !processOpen && isProcessBlk) {
                          return null
                        }
                        if (blk.type === 'thinking') {
                          return renderThinkingCard(`${msg.id}:${blk.id}`, blk.text, isStreaming)
                        }
                        if (blk.type === 'tool_group') {
                          return renderToolGroupCard(`${msg.id}:${blk.id}`, blk.tools)
                        }
                        return (
                          <div key={`${msg.id}:${blk.id}`} className={msg.status === 'error' ? 'wt-error-card' : 'wt-assistant-block'}>
                            {msg.status === 'error' ? (
                              blk.text
                            ) : (
                              <div className="md-body">
                                <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                                  {blk.text}
                                </ReactMarkdown>
                              </div>
                            )}
                          </div>
                        )
                      })
                    }

                    return (
                      <>
                        {(!showTurnHeader || processOpen) && msg.thinking && renderThinkingCard(msg.id, msg.thinking, isStreaming)}
                        {(!showTurnHeader || processOpen) && msg.toolCalls.length > 0 && renderToolGroupCard(msg.id, msg.toolCalls)}
                        {(msg.content || msg.status === 'streaming') && (
                          <div className={msg.status === 'error' ? 'wt-error-card' : 'wt-assistant-block'}>
                            {msg.status === 'error' ? (
                              msg.content
                            ) : (
                              <div className="md-body">
                                <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                                  {msg.content || '思考中…'}
                                </ReactMarkdown>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )
                  }

                  return (
                    <div key={msg.id} className="dsh-msg-assistant-wrap">
                      {renderTurnProcessHeader()}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                        {renderAssistantBody()}
                      </div>
                      {!isStreaming && (
                        <MessageActionsRow
                          text={msg.content}
                          time={msg.completedAt ?? msg.createdAt}
                          clock="end"
                          alwaysVisible={isLastAssistant && Boolean(msg.content)}
                          usageTotal={msg.usage?.totalTokens}
                          calendarDay={calendarDay}
                        />
                      )}
                    </div>
                  )
                })
              )}
              {isConvRunning && <RunningStatusBar startTime={activeRunStartTime} />}
              <div ref={chatEndRef} />
            </div>
            {!followingTail && (
              <Tooltip title="回到底部" placement="left">
                <button
                  type="button"
                  className="dsh-to-bottom-btn"
                  aria-label="回到底部"
                  onClick={scrollChatToBottom}
                >
                  <ChevronDown size={16} />
                </button>
              </Tooltip>
            )}
          </div>

          {/* Native Composer */}
          <div style={{ padding: '12px 24px 18px', borderTop: '1px solid var(--border-subtle)', background: 'var(--bg-panel)' }}>
            {activeQueue.length > 0 && activeConvId && (
              <div className="dsh-queue-dock" data-queue-dock="">
                {(activeQueue.length > 1 || activeQueuePaused) && (
                  <div
                    role="button"
                    tabIndex={0}
                    className="dsh-queue-header"
                    onClick={() =>
                      setQueueExpandedByConv((prev) => ({
                        ...prev,
                        [activeConvId]: !prev[activeConvId]
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setQueueExpandedByConv((prev) => ({
                          ...prev,
                          [activeConvId]: !prev[activeConvId]
                        }))
                      }
                    }}
                  >
                    <span>
                      {activeQueuePaused
                        ? `待发送队列已暂停（${activeQueue.length}）`
                        : `待发送队列（${activeQueue.length}）· 当前轮次结束后自动发送`}
                    </span>
                    <Space size={6} onClick={(e) => e.stopPropagation()}>
                      {activeQueuePaused && (
                        <Button
                          size="small"
                          type="link"
                          style={{ height: 20, paddingInline: 4, fontSize: 11 }}
                          onClick={() =>
                            setQueuePausedByConv((prev) => ({ ...prev, [activeConvId]: false }))
                          }
                        >
                          继续发送
                        </Button>
                      )}
                      {activeQueue.length > 1 && (
                        <span
                          style={{ display: 'inline-flex', alignItems: 'center' }}
                          onClick={() =>
                            setQueueExpandedByConv((prev) => ({
                              ...prev,
                              [activeConvId]: !prev[activeConvId]
                            }))
                          }
                        >
                          {activeQueueExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                        </span>
                      )}
                    </Space>
                  </div>
                )}
                {(activeQueue.length === 1 || activeQueueExpanded) && (
                  <div className="dsh-queue-list">
                    {activeQueue.map((item) => {
                      const isEditing = editingQueueItem?.id === item.id
                      return (
                        <div key={item.id} className="dsh-queue-row">
                          {isEditing ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
                              <Input
                                size="small"
                                value={editingQueueItem.text}
                                autoFocus
                                onChange={(e) =>
                                  setEditingQueueItem({ id: item.id, text: e.target.value })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && editingQueueItem.text.trim()) {
                                    setQueuedByConv((prev) => ({
                                      ...prev,
                                      [activeConvId]: (prev[activeConvId] ?? []).map((q) =>
                                        q.id === item.id
                                          ? { ...q, text: editingQueueItem.text.trim() }
                                          : q
                                      )
                                    }))
                                    setEditingQueueItem(null)
                                  } else if (e.key === 'Escape') {
                                    setEditingQueueItem(null)
                                  }
                                }}
                              />
                              <Button
                                size="small"
                                type="text"
                                icon={<Check size={12} color="#4ade80" />}
                                disabled={!editingQueueItem.text.trim()}
                                onClick={() => {
                                  setQueuedByConv((prev) => ({
                                    ...prev,
                                    [activeConvId]: (prev[activeConvId] ?? []).map((q) =>
                                      q.id === item.id
                                        ? { ...q, text: editingQueueItem.text.trim() }
                                        : q
                                    )
                                  }))
                                  setEditingQueueItem(null)
                                }}
                              />
                              <Button
                                size="small"
                                type="text"
                                icon={<X size={12} />}
                                onClick={() => setEditingQueueItem(null)}
                              />
                            </div>
                          ) : (
                            <>
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  flex: 1
                                }}
                              >
                                {item.text || `[${item.filePaths.length} 个附件]`}
                              </span>
                              <Space size={2}>
                                {item.text && (
                                  <Tooltip title="编辑">
                                    <Button
                                      size="small"
                                      type="text"
                                      icon={<Pencil size={11} />}
                                      onClick={() =>
                                        setEditingQueueItem({ id: item.id, text: item.text })
                                      }
                                    />
                                  </Tooltip>
                                )}
                                <Tooltip title="删除">
                                  <Button
                                    size="small"
                                    type="text"
                                    icon={<Trash2 size={11} />}
                                    onClick={() => {
                                      setQueuedByConv((prev) => ({
                                        ...prev,
                                        [activeConvId]: (prev[activeConvId] ?? []).filter(
                                          (q) => q.id !== item.id
                                        )
                                      }))
                                    }}
                                  />
                                </Tooltip>
                              </Space>
                            </>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            <div className="dsh-composer-card">
              {attachments.length > 0 && (
                <Space size={6} wrap>
                  {attachments.map((file) => (
                    <Tag
                      key={file}
                      closable
                      onClose={() => setAttachments((prev) => prev.filter((f) => f !== file))}
                      icon={<Paperclip size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />}
                      style={{ margin: 0 }}
                    >
                      {file.split(/[\\/]/).pop()}
                    </Tag>
                  ))}
                </Space>
              )}

              <Input.TextArea
                className="dsh-composer-input"
                spellCheck={false}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
                autoSize={{ minRows: 2, maxRows: 8 }}
                variant="borderless"
                placeholder="描述你想构建的内容（Enter 发送，Shift+Enter 换行）"
              />

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <Space size={6}>
                  <Popover
                    open={plusOpen}
                    onOpenChange={setPlusOpen}
                    trigger="click"
                    placement="topLeft"
                    content={plusMenuContent}
                  >
                    <Button size="small" shape="circle" icon={<Plus size={14} />} />
                  </Popover>

                  <Select
                    size="small"
                    variant="filled"
                    style={{ minWidth: 124 }}
                    value={activeConv?.permissionMode ?? 'danger-full-access'}
                    prefix={<Shield size={12} style={{ color: '#818cf8' }} />}
                    options={PERMISSION_OPTIONS}
                    onChange={(preset: DshPermissionPreset) => {
                      if (activeConvId) {
                        void window.pirtenApi
                          .dshSetPermission({ conversationId: activeConvId, preset })
                          .then(() => refreshConversations())
                      }
                    }}
                  />

                  {accounts.length > 0 && activeConvId && (
                    <Select
                      size="small"
                      variant="filled"
                      style={{ minWidth: 140, maxWidth: 210 }}
                      value={activeConv?.pinnedAccountId ?? ''}
                      options={[
                        {
                          value: '',
                          label:
                            settings.accountSelectionStrategy === 'manual'
                              ? '账号：默认手动'
                              : '账号：自动分配'
                        },
                        ...accounts
                          .filter((a) => a.enabled)
                          .map((a) => ({
                            value: a.id,
                            label: `${a.name} (${a.passRate}%)`
                          }))
                      ]}
                      onChange={(accId: string) => {
                        const target = accounts.find((a) => a.id === accId)
                        void window.pirtenApi
                          .dshSetPinnedAccount({
                            conversationId: activeConvId,
                            accountId: accId || null
                          })
                          .then(() => refreshConversations())
                          .then(() => {
                            message.success(
                              target
                                ? `已为当前对话指定子 Agent 账号：${target.name}`
                                : '已恢复按策略自动分配账号。'
                            )
                          })
                      }}
                    />
                  )}
                </Space>

                <Space size={8}>
                  <Select
                    size="small"
                    variant="filled"
                    style={{ minWidth: 210 }}
                    value={defaultProfile?.id}
                    placeholder="选择决策模型"
                    disabled={supervisorProfiles.length === 0}
                    options={supervisorProfiles.map((p) => ({
                      value: p.id,
                      label: `${p.name} · ${p.model}`
                    }))}
                    onChange={(profileId) => {
                      const doSwitch = () => {
                        void window.pirtenApi.dshSwitchModel({ profileId }).then((next) => {
                          setDshState(next)
                          onRefresh()
                          message.success('已切换工作台决策模型。')
                        })
                      }
                      const runningCount = dshState.runningConversationIds?.length ?? 0
                      if (runningCount > 0) {
                        Modal.confirm({
                          title: '确认切换决策模型？',
                          content: `切换模型需要重启 DSH 引擎，当前有 ${runningCount} 个对话正在运行中。`,
                          okText: '确认切换',
                          cancelText: '取消',
                          onOk: doSwitch
                        })
                        return
                      }
                      doSwitch()
                    }}
                  />
                  {primaryStops ? (
                    <Tooltip title="停止当前调度">
                      <Button
                        type="primary"
                        danger
                        shape="circle"
                        size="small"
                        aria-label="停止当前调度"
                        icon={<Square size={11} fill="currentColor" />}
                        loading={aborting}
                        onClick={() => void handleAbort()}
                      />
                    </Tooltip>
                  ) : primaryResumesQueue ? (
                    <Tooltip title="继续发送队列">
                      <Button
                        type="primary"
                        shape="circle"
                        size="small"
                        aria-label="继续发送队列"
                        icon={<Play size={12} fill="currentColor" />}
                        onClick={() => {
                          if (activeConvId) {
                            setQueuePausedByConv((prev) => ({ ...prev, [activeConvId]: false }))
                          }
                        }}
                      />
                    </Tooltip>
                  ) : (
                    <Tooltip
                      title={
                        sending
                          ? '正在发送…'
                          : isConvRunning && !composerEmpty
                            ? '加入发送队列（当前轮次结束后自动发送）'
                            : '发送'
                      }
                    >
                      <Button
                        type="primary"
                        shape="circle"
                        size="small"
                        aria-label={sending ? '正在发送' : isConvRunning && !composerEmpty ? '加入发送队列' : '发送'}
                        icon={<Send size={13} />}
                        loading={sending}
                        disabled={(!isConvRunning && composerEmpty) || aborting}
                        onClick={() => void handleSend()}
                      />
                    </Tooltip>
                  )}
                </Space>
              </div>
            </div>
          </div>
        </div>

        {/* Collapsible Right Drawer: Live Worker Monitor */}
        {drawerOpen && (
          <div className="worker-drawer-panel">
            <div
              style={{
                padding: '12px 14px',
                borderBottom: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 13.5, fontWeight: 600, letterSpacing: '-0.01em' }}>
                  子任务实时监控 ({activeTasks.length})
                </span>
                <span className="tabular" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  ≥{MIN_USER_TURNS} 轮用户 / ≥{MIN_SAFE_ASSISTANT_TURNS} 轮助手
                </span>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {visibleTasks.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      当前暂无活跃子任务。历史子任务可在左侧「所有聊天」对应对话下查看。
                    </span>
                  }
                />
              ) : (
                visibleTasks.map((task) => {
                  const session = task.currentSessionId ? sessionById.get(task.currentSessionId) : undefined
                  const account = task.assignedAccountId ? accountById.get(task.assignedAccountId) : undefined
                  const meta = TASK_STATUS_META[task.status]
                  const isRunning = ['running', 'handing_off', 'verifying'].includes(task.status)
                  const userTurns = session?.userTurns ?? 0
                  const asstTurns = session?.assistantAndToolTurns ?? 0
                  const inputTokens = session?.inputTokens ?? 0
                  const cachedTokens = session?.cachedInputTokens ?? 0
                  const outputTokens = session?.outputTokens ?? 0
                  const speed = session?.tokensPerSec ?? 0
                  const cachePct = inputTokens > 0 ? Math.min(100, Math.round((cachedTokens / inputTokens) * 100)) : 0
                  const handoffTarget = account?.recommendedHandoffTurns ?? settings.handoffTurnThreshold
                  const gateOk = userTurns >= MIN_USER_TURNS && asstTurns >= MIN_SAFE_ASSISTANT_TURNS
                  const progressPct = Math.min(100, Math.round((asstTurns / Math.max(1, handoffTarget)) * 100))
                  const gatePct = Math.min(100, Math.round((MIN_SAFE_ASSISTANT_TURNS / Math.max(1, handoffTarget)) * 100))
                  const ownerConv = task.conversationId ? convById.get(task.conversationId) ?? null : null
                  const isCurrentConv = Boolean(task.conversationId && task.conversationId === activeConvId)

                  return (
                    <div
                      key={task.id}
                      className={`worker-card${isRunning ? ' is-running' : ''}${isCurrentConv ? ' is-current-conv' : ''}`}
                      onClick={() => void openInspect(task)}
                    >
                      <div className="worker-card-header">
                        <span className="worker-card-title">{task.title}</span>
                        <Tag color={meta.color} style={{ margin: 0, flexShrink: 0, fontSize: 10.5, lineHeight: '18px' }}>
                          {isRunning && (
                            <span
                              className="titlebar-dot active"
                              style={{ display: 'inline-block', width: 5, height: 5, marginRight: 4, verticalAlign: 'middle' }}
                            />
                          )}
                          {meta.label}
                        </Tag>
                      </div>

                      <div className="worker-meta-row" style={{ flexWrap: 'wrap' }}>
                        {ownerConv ? (
                          <button
                            type="button"
                            className={`worker-conv-link${isCurrentConv ? ' is-current' : ''}`}
                            title={`跳转到所属对话：${ownerConv.title}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleSelectConversation(ownerConv.id)
                            }}
                          >
                            <MessageSquare size={10} style={{ flexShrink: 0 }} />
                            <span>{isCurrentConv ? '当前对话' : ownerConv.title}</span>
                          </button>
                        ) : (
                          <span className="worker-conv-muted">
                            {task.conversationId ? '原对话已删除' : '未关联对话'}
                          </span>
                        )}
                      </div>

                      <div className="worker-meta-row">
                        <span>{task.cliType}</span>
                        {account && <span>· {account.name}</span>}
                        {account?.magpieProviderId && (
                          <Tag color="purple" style={{ margin: 0, fontSize: 10, lineHeight: '16px', paddingInline: 5 }}>
                            {account.magpieProviderId}
                          </Tag>
                        )}
                      </div>

                      <div className="worker-metrics-grid">
                        <div className="worker-metric-cell">
                          <span className="worker-metric-label">轮次（用 / 助）</span>
                          <span className="worker-metric-value">
                            <span style={{ color: userTurns >= MIN_USER_TURNS ? '#4ade80' : '#fbbf24' }}>
                              {userTurns}/{MIN_USER_TURNS}
                            </span>
                            <span style={{ color: 'var(--text-muted)' }}>·</span>
                            <span style={{ color: asstTurns >= MIN_SAFE_ASSISTANT_TURNS ? '#4ade80' : '#fbbf24' }}>
                              {asstTurns}/{handoffTarget}
                            </span>
                          </span>
                        </div>
                        <Tooltip title={inputTokens > 0 ? `单次请求上下文（缓存 ${formatTokensCompact(cachedTokens)} · ${cachePct}%）` : '暂无上下文数据'}>
                          <div className="worker-metric-cell">
                            <span className="worker-metric-label">上下文</span>
                            <span className="worker-metric-value">
                              {formatTokensCompact(inputTokens)}/{Math.round(settings.handoffTokenThreshold / 1000)}K
                            </span>
                          </div>
                        </Tooltip>
                        <div className={`worker-metric-cell${isRunning && speed > 0 ? ' worker-speed-live' : ''}`}>
                          <span className="worker-metric-label">实时速率</span>
                          <span className="worker-metric-value">
                            <Zap size={10} style={{ opacity: speed > 0 ? 1 : 0.45, flexShrink: 0 }} />
                            <span>{formatSpeed(speed, isRunning)}</span>
                          </span>
                        </div>
                        <div className="worker-metric-cell">
                          <span className="worker-metric-label">累计输出</span>
                          <span className="worker-metric-value">{formatTokensCompact(outputTokens)} tok</span>
                        </div>
                      </div>

                      <Tooltip title={`安全门禁 ≥${MIN_SAFE_ASSISTANT_TURNS} 轮 ｜ 交接阈值 ${handoffTarget} 轮`}>
                        <div className="worker-progress-track">
                          <div
                            className={`worker-progress-fill ${gateOk ? 'ready' : progressPct > 85 ? 'warn' : ''}`}
                            style={{ width: `${progressPct}%` }}
                          />
                          <div className="worker-progress-gate" style={{ left: `${gatePct}%` }} />
                        </div>
                      </Tooltip>

                      <div className="worker-card-footer">
                        {gateOk ? (
                          <span className="worker-gate-badge ok">
                            <CheckCircle2 size={10} />
                            门禁已达
                          </span>
                        ) : ['paused', 'failed', 'ready_to_merge'].includes(task.status) ? (
                          <span className="worker-gate-badge pending" style={{ color: '#f59e0b' }}>
                            未达标（差 {Math.max(0, 15 - asstTurns)} 轮）
                          </span>
                        ) : (
                          <span className="worker-gate-badge pending">
                            门禁 {asstTurns}/{MIN_SAFE_ASSISTANT_TURNS}
                          </span>
                        )}
                        <div onClick={(e) => e.stopPropagation()}>
                          {['running', 'handing_off', 'verifying', 'queued'].includes(task.status) ? (
                            <Button size="small" icon={<Pause size={11} />} onClick={() => void window.pirtenApi.pauseTask(task.id)}>
                              暂停
                            </Button>
                          ) : task.status !== 'merged' ? (
                            <Button size="small" icon={<Play size={11} />} onClick={() => void window.pirtenApi.resumeTask(task.id)}>
                              继续
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* All Conversations Drawer (Codex Desktop-style folder grouping) */}
      <Drawer
        title="所有聊天"
        placement="left"
        width={380}
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        extra={
          <Space size={6}>
            <Tooltip title="选择项目文件夹并新建对话">
              <Button
                size="small"
                icon={<FolderPlus size={12} />}
                onClick={() => {
                  void window.pirtenApi.pickDirectory().then((dir) => {
                    if (!dir) return
                    setHistoryOpen(false)
                    void handleNewChat(dir)
                  })
                }}
              >
                新建项目
              </Button>
            </Tooltip>
            <Button
              size="small"
              type="primary"
              icon={<Plus size={12} />}
              onClick={() => {
                setHistoryOpen(false)
                void handleNewChat(activeConv?.workspaceDir)
              }}
            >
              新建
            </Button>
          </Space>
        }
      >
        <div className="conv-drawer-controls">
          <Input
            size="small"
            allowClear
            prefix={<Search size={12} style={{ color: 'var(--text-muted)' }} />}
            placeholder="筛选文件夹或对话标题…"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Segmented
              size="small"
              value={historyGroupMode}
              onChange={(val) => setHistoryGroupMode(val as 'folder' | 'time')}
              options={[
                { value: 'folder', label: '按文件夹' },
                { value: 'time', label: '按时间' }
              ]}
            />
            <Segmented
              size="small"
              value={historyFilter}
              onChange={(val) => setHistoryFilter(val as 'all' | 'active')}
              options={[
                { value: 'all', label: `全部 (${conversations.length})` },
                {
                  value: 'active',
                  label: `运行中 (${
                    conversations.filter(
                      (c) => runningConvIdSet.has(c.id) || (activeTaskCountByConv.get(c.id) ?? 0) > 0
                    ).length
                  })`
                }
              ]}
            />
          </div>
        </div>

        {filteredHistoryConvs.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={conversations.length === 0 ? '暂无聊天记录' : '没有匹配的对话'}
          />
        ) : historyGroupMode === 'folder' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {folderGroups.map((group) => {
              const isCollapsed = collapsedFolders.has(group.key)
              const toggleFolder = () => {
                setCollapsedFolders((prev) => {
                  const next = new Set(prev)
                  if (next.has(group.key)) next.delete(group.key)
                  else next.add(group.key)
                  return next
                })
              }
              return (
                <div key={group.key} className="conv-folder-group">
                  <div className="conv-folder-header" onClick={toggleFolder}>
                    <div className="conv-folder-left">
                      {isCollapsed ? (
                        <ChevronRight size={13} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
                      ) : (
                        <ChevronDown size={13} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
                      )}
                      {isCollapsed ? (
                        <Folder size={13} style={{ flexShrink: 0, color: '#94a3b8' }} />
                      ) : (
                        <FolderOpen size={13} style={{ flexShrink: 0, color: '#a5b4fc' }} />
                      )}
                      <Tooltip title={group.fullPath || '默认工作区'} placement="right">
                        <span className="conv-folder-name">{group.name}</span>
                      </Tooltip>
                    </div>
                    <div className="conv-folder-right" onClick={(e) => e.stopPropagation()}>
                      {group.runningCount > 0 && <span className="dsh-tab-unread" style={{ background: '#60a5fa' }} />}
                      {group.workerCount > 0 && (
                        <span className="dsh-tab-badge tabular">{group.workerCount}</span>
                      )}
                      <span className="conv-folder-count tabular">{group.items.length}</span>
                      <Tooltip title="在此文件夹新建对话">
                        <button
                          type="button"
                          className="conv-folder-add"
                          aria-label={`在 ${group.name} 新建对话`}
                          onClick={() => {
                            setHistoryOpen(false)
                            void handleNewChat(group.fullPath || undefined)
                          }}
                        >
                          <Plus size={12} />
                        </button>
                      </Tooltip>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="conv-folder-list">
                      {group.items.map((c) => {
                        const isRowActive = c.id === activeConvId
                        const isRowRunning = runningConvIdSet.has(c.id)
                        const isRowUnread = unreadConvIds.has(c.id) && !isRowActive
                        const rowWorkerCount = activeTaskCountByConv.get(c.id) ?? 0
                        const convTasks = tasksByConvId.get(c.id) ?? []
                        const isTasksExpanded = expandedConvTasks.has(c.id)
                        return (
                          <div key={c.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div
                              className={`conv-tree-item${isRowActive ? ' active' : ''}`}
                              onClick={() => {
                                handleSelectConversation(c.id)
                                setHistoryOpen(false)
                              }}
                            >
                              <div className="conv-tree-main">
                                <div className="conv-tree-title-row">
                                  {isRowRunning ? (
                                    <Loader2 size={11} className="spin-icon" color="#60a5fa" style={{ flexShrink: 0 }} />
                                  ) : isRowUnread ? (
                                    <span className="dsh-tab-unread" />
                                  ) : null}
                                  <span className="conv-tree-title">{c.title}</span>
                                </div>
                                <div className="conv-tree-meta">
                                  <span className="tabular">{formatMessageClock(c.updatedAt, calendarDay)}</span>
                                  {convTasks.length > 0 && (
                                    <button
                                      type="button"
                                      className="dsh-tab-badge tabular"
                                      style={{
                                        border: 'none',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 2
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        toggleConvTasks(c.id)
                                      }}
                                    >
                                      {isTasksExpanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                                      {convTasks.length} 子任务{rowWorkerCount > 0 ? ` (${rowWorkerCount}活跃)` : ''}
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="conv-tree-actions" onClick={(e) => e.stopPropagation()}>
                                <Tooltip title="重命名对话">
                                  <Button
                                    size="small"
                                    type="text"
                                    icon={<Pencil size={11} />}
                                    onClick={() => handleRenameConversation(c)}
                                  />
                                </Tooltip>
                                <Tooltip title="移至其他文件夹">
                                  <Button
                                    size="small"
                                    type="text"
                                    icon={<FolderOpen size={11} />}
                                    onClick={() => void handleMoveConversationFolder(c)}
                                  />
                                </Tooltip>
                                <Tooltip title="删除对话">
                                  <Button
                                    size="small"
                                    type="text"
                                    danger
                                    icon={<Trash2 size={11} />}
                                    onClick={() => handleDeleteConversation(c)}
                                  />
                                </Tooltip>
                              </div>
                            </div>
                            {isTasksExpanded && convTasks.length > 0 && (
                              <div className="conv-subtask-list">
                                {convTasks.map((t) => {
                                  const tMeta = TASK_STATUS_META[t.status]
                                  const tSession = t.currentSessionId ? sessionById.get(t.currentSessionId) : undefined
                                  return (
                                    <button
                                      key={t.id}
                                      type="button"
                                      className="conv-subtask-item"
                                      onClick={() => {
                                        setHistoryOpen(false)
                                        void openInspect(t)
                                      }}
                                    >
                                      <Tag color={tMeta.color} style={{ margin: 0, fontSize: 10, lineHeight: '15px', paddingInline: 4 }}>
                                        {tMeta.label}
                                      </Tag>
                                      <span className="conv-subtask-title">{t.title}</span>
                                      <span className="tabular" style={{ fontSize: 10.5, color: 'var(--text-muted)', flexShrink: 0 }}>
                                        {tSession?.userTurns ?? 0}/{tSession?.assistantAndToolTurns ?? 0}轮
                                      </span>
                                    </button>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {filteredHistoryConvs.map((c) => {
              const folder = getFolderDisplayName(c.workspaceDir, settings.defaultWorkspaceDir)
              const isRowActive = c.id === activeConvId
              const isRowRunning = runningConvIdSet.has(c.id)
              const isRowUnread = unreadConvIds.has(c.id) && !isRowActive
              const rowWorkerCount = activeTaskCountByConv.get(c.id) ?? 0
              const convTasks = tasksByConvId.get(c.id) ?? []
              const isTasksExpanded = expandedConvTasks.has(c.id)
              return (
                <div key={c.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div
                    className={`conv-tree-item${isRowActive ? ' active' : ''}`}
                    onClick={() => {
                      handleSelectConversation(c.id)
                      setHistoryOpen(false)
                    }}
                  >
                    <div className="conv-tree-main">
                      <div className="conv-tree-title-row">
                        {isRowRunning ? (
                          <Loader2 size={11} className="spin-icon" color="#60a5fa" style={{ flexShrink: 0 }} />
                        ) : isRowUnread ? (
                          <span className="dsh-tab-unread" />
                        ) : null}
                        <span className="conv-tree-title">{c.title}</span>
                      </div>
                      <div className="conv-tree-meta">
                        <span className="conv-folder-tag">
                          <Folder size={10} />
                          <span>{folder.name}</span>
                        </span>
                        <span className="tabular">{formatMessageClock(c.updatedAt, calendarDay)}</span>
                        {convTasks.length > 0 && (
                          <button
                            type="button"
                            className="dsh-tab-badge tabular"
                            style={{
                              border: 'none',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 2
                            }}
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleConvTasks(c.id)
                            }}
                          >
                            {isTasksExpanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                            {convTasks.length} 子任务{rowWorkerCount > 0 ? ` (${rowWorkerCount}活跃)` : ''}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="conv-tree-actions" onClick={(e) => e.stopPropagation()}>
                      <Tooltip title="移至其他文件夹">
                        <Button
                          size="small"
                          type="text"
                          icon={<FolderOpen size={11} />}
                          onClick={() => void handleMoveConversationFolder(c)}
                        />
                      </Tooltip>
                      <Tooltip title="删除对话">
                        <Button
                          size="small"
                          type="text"
                          danger
                          icon={<Trash2 size={11} />}
                          onClick={() => handleDeleteConversation(c)}
                        />
                      </Tooltip>
                    </div>
                  </div>
                  {isTasksExpanded && convTasks.length > 0 && (
                    <div className="conv-subtask-list">
                      {convTasks.map((t) => {
                        const tMeta = TASK_STATUS_META[t.status]
                        const tSession = t.currentSessionId ? sessionById.get(t.currentSessionId) : undefined
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className="conv-subtask-item"
                            onClick={() => {
                              setHistoryOpen(false)
                              void openInspect(t)
                            }}
                          >
                            <Tag color={tMeta.color} style={{ margin: 0, fontSize: 10, lineHeight: '15px', paddingInline: 4 }}>
                              {tMeta.label}
                            </Tag>
                            <span className="conv-subtask-title">{t.title}</span>
                            <span className="tabular" style={{ fontSize: 10.5, color: 'var(--text-muted)', flexShrink: 0 }}>
                              {tSession?.userTurns ?? 0}/{tSession?.assistantAndToolTurns ?? 0}轮
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {orphanTasks.length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
            <button
              type="button"
              className="conv-folder-header"
              style={{ width: '100%', background: 'transparent', border: 'none', textAlign: 'left', padding: '4px 6px' }}
              onClick={() => setLegacyTasksExpanded((v) => !v)}
            >
              <div className="conv-folder-left">
                {legacyTasksExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span className="conv-folder-name" style={{ fontSize: 12 }}>
                  未关联对话的历史子任务 ({orphanTasks.length})
                </span>
              </div>
            </button>
            {legacyTasksExpanded && (
              <div className="conv-subtask-list" style={{ marginTop: 6, marginLeft: 0 }}>
                {orphanTasks.map((t) => {
                  const tMeta = TASK_STATUS_META[t.status]
                  const tSession = t.currentSessionId ? sessionById.get(t.currentSessionId) : undefined
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className="conv-subtask-item"
                      onClick={() => {
                        setHistoryOpen(false)
                        void openInspect(t)
                      }}
                    >
                      <Tag color={tMeta.color} style={{ margin: 0, fontSize: 10, lineHeight: '15px', paddingInline: 4 }}>
                        {tMeta.label}
                      </Tag>
                      <span className="conv-subtask-title">{t.title}</span>
                      <span className="tabular" style={{ fontSize: 10.5, color: 'var(--text-muted)', flexShrink: 0 }}>
                        {tSession?.userTurns ?? 0}/{tSession?.assistantAndToolTurns ?? 0}轮
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Search Conversations Modal */}
      <Modal
        title="搜索工作区聊天"
        open={searchOpen}
        onCancel={() => setSearchOpen(false)}
        footer={null}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Input
            prefix={<Search size={14} />}
            placeholder="输入标题或聊天内容关键字…"
            value={searchQuery}
            onChange={(e) => void handleSearch(e.target.value)}
            autoFocus
          />
          <div style={{ maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {searchResults.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无匹配聊天" />
            ) : (
              searchResults.map((c) => {
                const folder = getFolderDisplayName(c.workspaceDir, settings.defaultWorkspaceDir)
                const isRowRunning = runningConvIdSet.has(c.id)
                const isRowUnread = unreadConvIds.has(c.id) && c.id !== activeConvId
                const rowWorkerCount = activeTaskCountByConv.get(c.id) ?? 0
                return (
                  <div
                    key={c.id}
                    className="worker-card"
                    style={{ padding: '8px 12px' }}
                    onClick={() => {
                      handleSelectConversation(c.id)
                      setSearchOpen(false)
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {isRowUnread && <span className="dsh-tab-unread" />}
                      <span style={{ fontSize: 12.5, fontWeight: 500 }}>{c.title}</span>
                      <span className="conv-folder-tag">
                        <Folder size={10} />
                        <span>{folder.name}</span>
                      </span>
                      {isRowRunning && <Tag color="processing" style={{ margin: 0, fontSize: 10, lineHeight: '16px', paddingInline: 5 }}>运行中</Tag>}
                      {rowWorkerCount > 0 && <Tag color="purple" style={{ margin: 0, fontSize: 10, lineHeight: '16px', paddingInline: 5 }}>{rowWorkerCount} 个子任务</Tag>}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {new Date(c.updatedAt).toLocaleString('zh-CN')}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>
      </Modal>

      {/* Live Worker Inspection & DSH-style Timeline Drawer */}
      <Drawer
        title={
          inspectTask ? (
            <Space>
              <GitBranch size={14} />
              <span>{inspectTask.title}</span>
              <Tag color={TASK_STATUS_META[inspectTask.status].color}>
                {TASK_STATUS_META[inspectTask.status].label}
              </Tag>
            </Space>
          ) : null
        }
        width={720}
        open={Boolean(inspectTask)}
        onClose={() => setInspectTaskId(null)}
        extra={
          inspectTask && (
            <Space size="small" wrap>
              {['paused', 'failed', 'ready_to_merge'].includes(inspectTask.status) &&
                inspectSession &&
                (inspectSession.userTurns < (settings.minUserTurns || MIN_USER_TURNS) ||
                  inspectSession.assistantAndToolTurns < 15) && (
                  <Button
                    size="small"
                    icon={<Zap size={12} />}
                    onClick={() => {
                      void window.pirtenApi
                        .sendFollowup(
                          inspectTask.id,
                          '请对当前改动做一次完整的代码审查、边界条件核对与测试验证，并汇报实际执行结果。'
                        )
                        .then(() => message.success('已发送补验追问'))
                        .catch((err) =>
                          message.error(`发送失败：${err instanceof Error ? err.message : String(err)}`)
                        )
                    }}
                  >
                    补一轮验证
                  </Button>
                )}
              {inspectTask.status !== 'merged' &&
                !['running', 'handing_off', 'verifying', 'queued'].includes(inspectTask.status) && (
                  <Button
                    size="small"
                    icon={<Play size={12} />}
                    onClick={() => void window.pirtenApi.resumeTask(inspectTask.id)}
                  >
                    继续
                  </Button>
                )}
              {inspectSession?.externalSessionId && inspectTask.worktreePath && (
                <>
                  <Button
                    size="small"
                    icon={<Terminal size={12} />}
                    onClick={() => {
                      void window.pirtenApi
                        .attachTerminal(inspectTask.id)
                        .then(() => message.success('已尝试打开终端接管'))
                        .catch((err) =>
                          message.error(`接管失败：${err instanceof Error ? err.message : String(err)}`)
                        )
                    }}
                  >
                    终端接管
                  </Button>
                  <Button
                    size="small"
                    icon={<Copy size={12} />}
                    onClick={() => {
                      void window.pirtenApi
                        .getResumeCommand(inspectTask.id)
                        .then((cmd) => navigator.clipboard.writeText(cmd))
                        .then(() => message.success('已复制恢复命令到剪贴板'))
                        .catch((err) =>
                          message.error(`获取命令失败：${err instanceof Error ? err.message : String(err)}`)
                        )
                    }}
                  >
                    复制恢复命令
                  </Button>
                </>
              )}
              {inspectTask.worktreePath &&
                inspectTask.status !== 'merged' &&
                !['running', 'handing_off', 'verifying'].includes(inspectTask.status) && (
                  <Dropdown
                    menu={{
                      items: (['codex', 'opencode', 'gemini-cli'] as const)
                        .filter((cli) => cli !== inspectTask.cliType)
                        .map((cli) => ({
                          key: cli,
                          label:
                            cli === 'codex'
                              ? '换用 Codex CLI 续跑'
                              : cli === 'opencode'
                                ? '换用 OpenCode 续跑'
                                : '换用 Gemini CLI 续跑',
                          onClick: () => {
                            void window.pirtenApi
                              .continueTaskWithCli({ taskId: inspectTask.id, cliType: cli })
                              .then(() => message.success(`已切换为 ${cli} 继续执行`))
                              .catch((err) =>
                                message.error(
                                  `切换失败：${err instanceof Error ? err.message : String(err)}`
                                )
                              )
                          }
                        }))
                    }}
                  >
                    <Button size="small">
                      换 CLI 续跑 <ChevronDown size={11} />
                    </Button>
                  </Dropdown>
                )}
              {inspectTask.worktreePath && inspectTask.branchName && (
                <Button size="small" icon={<RefreshCw size={12} />} loading={refreshingDiff} onClick={() => void refreshInspectDiff(inspectTask)}>
                  刷新 Diff
                </Button>
              )}
              {inspectTask.status === 'ready_to_merge' && (
                <Button
                  size="small"
                  type="primary"
                  icon={<GitMerge size={12} />}
                  onClick={() => {
                    void window.pirtenApi.mergeTask(inspectTask.id).then((res) => {
                      if (res.merged) message.success(res.message)
                      else message.error(res.message)
                    })
                  }}
                >
                  合并分支
                </Button>
              )}
            </Space>
          )
        }
      >
        {inspectTask && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%' }}>
            <div style={{ padding: '8px 10px', borderRadius: 6, background: 'rgba(255,255,255,0.03)', fontSize: 12, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
              <Space size="small" wrap>
                <span>CLI: <strong>{inspectTask.cliType}</strong></span>
                {inspectAccount && <span>账号: <strong>{inspectAccount.name}</strong></span>}
                {inspectAccount?.magpieProviderId && <Tag color="purple" style={{ margin: 0 }}>{inspectAccount.magpieProviderId}</Tag>}
                {inspectTask.conversationId && convById.has(inspectTask.conversationId) ? (
                  <Space size={4}>
                    <span style={{ color: 'var(--text-muted)' }}>
                      所属对话: <strong>{convById.get(inspectTask.conversationId)!.title}</strong>
                    </span>
                    <Button
                      size="small"
                      type="link"
                      style={{ height: 18, paddingInline: 2, fontSize: 11.5 }}
                      onClick={() => {
                        handleSelectConversation(inspectTask.conversationId!)
                        setInspectTaskId(null)
                      }}
                    >
                      跳转对话
                    </Button>
                  </Space>
                ) : (
                  <span style={{ color: 'var(--text-muted)' }}>
                    {inspectTask.conversationId ? '所属对话：原对话已删除' : '所属对话：未关联'}
                  </span>
                )}
              </Space>
              <span className="mono" style={{ fontSize: 11 }}>
                用户 {inspectSession?.userTurns ?? 0}/{MIN_USER_TURNS} · 助手 {inspectSession?.assistantAndToolTurns ?? 0}/{inspectAccount?.recommendedHandoffTurns ?? settings.handoffTurnThreshold} · 上下文 {formatTokensCompact(inspectSession?.inputTokens ?? 0)} · 输出 {formatTokensCompact(inspectSession?.outputTokens ?? 0)} ·{' '}
                <span style={{ color: (inspectSession?.tokensPerSec ?? 0) > 0 ? '#34d399' : undefined }}>
                  {formatSpeed(inspectSession?.tokensPerSec ?? 0, ['running', 'handing_off', 'verifying'].includes(inspectTask.status))}
                </span>
              </span>
            </div>

            <Segmented
              block
              size="small"
              value={inspectViewMode}
              onChange={(val) => {
                const mode = val as 'timeline' | 'diff' | 'raw'
                setInspectViewMode(mode)
                if (mode === 'diff' && inspectTask?.worktreePath && inspectTask?.branchName) {
                  void refreshInspectDiff(inspectTask)
                }
              }}
              options={[
                { value: 'timeline', label: '对话进度' },
                { value: 'diff', label: `Git 改动${inspectDiff?.hasChanges ? ' •' : ''}` },
                { value: 'raw', label: `原始日志 (${inspectEvents.length})` }
              ]}
            />

            {inspectViewMode === 'diff' ? (
              <div style={{ flex: 1, minHeight: 180, display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }}>
                {inspectDiff ? (
                  <>
                    {inspectDiff.statusShort ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {parseGitStatusEntries(inspectDiff.statusShort).map((entry, idx) => (
                          <div
                            key={`${entry.filePath}-${idx}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              padding: '4px 8px',
                              borderRadius: 6,
                              background: 'rgba(255,255,255,0.03)',
                              fontSize: 12
                            }}
                          >
                            <Tag color={entry.color} style={{ margin: 0, flexShrink: 0 }}>
                              {entry.label}
                            </Tag>
                            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                              {entry.filePath}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>当前无未提交改动</div>
                    )}
                    {inspectDiff.diff && (
                      <pre className="diff-box" style={{ minHeight: 160, whiteSpace: 'pre-wrap' }}>
                        {inspectDiff.diff}
                      </pre>
                    )}
                  </>
                ) : (
                  <pre className="diff-box" style={{ minHeight: 180, whiteSpace: 'pre-wrap' }}>
                    暂无 Diff 信息，可点击右上角「刷新 Diff」。
                  </pre>
                )}
              </div>
            ) : inspectViewMode === 'raw' ? (
              <div style={{ flex: 1, minHeight: 180, display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto', padding: 8, borderRadius: 8, background: '#0c0d12', border: '1px solid var(--border-subtle)' }}>
                {inspectEvents.map((e) => (
                  <div key={e.id} style={{ fontSize: 11, padding: '4px 8px', borderRadius: 4, background: 'rgba(255,255,255,0.03)', fontFamily: 'var(--font-mono)', lineHeight: 1.45 }}>
                    <Tag style={{ marginRight: 6, fontSize: 10 }}>{e.kind}</Tag>
                    {e.summary}
                  </div>
                ))}
                <div ref={eventsEndRef} />
              </div>
            ) : (
              <div className="worker-timeline">
                {timelineBlocks.map((block) => {
                  if (block.type === 'user') {
                    const isLong = block.text.length > 180
                    const isOpen = expandedPrompts.has(block.id)
                    return (
                      <div key={block.id} className="wt-user-bubble">
                        <div>{isLong && !isOpen ? `${block.text.slice(0, 180)}…` : block.text}</div>
                        {isLong && (
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedPrompts((prev) => {
                                const next = new Set(prev)
                                if (next.has(block.id)) next.delete(block.id)
                                else next.add(block.id)
                                return next
                              })
                            }}
                            style={{ border: 'none', background: 'transparent', color: '#a5b4fc', fontSize: 11, padding: '4px 0 0', cursor: 'pointer' }}
                          >
                            {isOpen ? '收起指令' : '展开全部指令'}
                          </button>
                        )}
                      </div>
                    )
                  }
                  if (block.type === 'thinking') {
                    const isOpen = expandedWorkerThinking.has(block.id)
                    return (
                      <div key={block.id} className="wt-tool-group">
                        <button
                          type="button"
                          className="wt-tool-group-header"
                          onClick={() => {
                            setExpandedWorkerThinking((prev) => {
                              const next = new Set(prev)
                              if (next.has(block.id)) next.delete(block.id)
                              else next.add(block.id)
                              return next
                            })
                          }}
                        >
                          <span className="wt-tool-group-title">
                            <Sparkles size={12} color="#818cf8" />
                            <span>思考过程</span>
                          </span>
                          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>
                        {isOpen && (
                          <div className="wt-thinking-body" style={{ whiteSpace: 'pre-wrap' }}>
                            {block.text}
                          </div>
                        )}
                      </div>
                    )
                  }
                  if (block.type === 'assistant') {
                    return (
                      <div key={block.id} className="wt-assistant-block">
                        <div className="md-body">
                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                            {block.text}
                          </ReactMarkdown>
                        </div>
                      </div>
                    )
                  }
                  if (block.type === 'tool_group') {
                    const isExpanded = block.running || expandedToolGroups.has(block.id)
                    const latestLabel = block.items[block.items.length - 1]?.label ?? ''
                    return (
                      <div key={block.id} className="wt-tool-group">
                        <button
                          type="button"
                          className="wt-tool-group-header"
                          onClick={() => {
                            setExpandedToolGroups((prev) => {
                              const next = new Set(prev)
                              if (next.has(block.id)) next.delete(block.id)
                              else next.add(block.id)
                              return next
                            })
                          }}
                        >
                          <span className="wt-tool-group-title">
                            {block.running ? <Loader2 size={12} className="spin-icon" color="#818cf8" /> : <Wrench size={12} color="#34d399" />}
                            <span style={{ fontWeight: 500, color: 'var(--text)' }}>
                              {block.running ? `正在执行工具（${block.items.length}）` : `执行了 ${block.items.length} 项工具`}
                            </span>
                            <span className="wt-tool-group-preview">{latestLabel}</span>
                          </span>
                          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                        {isExpanded && (
                          <div className="wt-tool-list">
                            {block.items.map((item) => {
                              const detailKey = `${block.id}:${item.id}`
                              const detailOpen = expandedWorkerToolDetails.has(detailKey)
                              const hasDetail = Boolean(item.detail && item.detail.trim())
                              return (
                                <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  <button
                                    type="button"
                                    className="wt-tool-row is-clickable"
                                    onClick={() => {
                                      setExpandedWorkerToolDetails((prev) => {
                                        const next = new Set(prev)
                                        if (next.has(detailKey)) next.delete(detailKey)
                                        else next.add(detailKey)
                                        return next
                                      })
                                    }}
                                  >
                                    {item.done ? <CheckCircle2 size={11} color="#4ade80" /> : <Loader2 size={11} className="spin-icon" color="#818cf8" />}
                                    <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                                    {detailOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                  </button>
                                  {detailOpen && (
                                    <div className="wt-tool-detail-box">
                                      {hasDetail ? (
                                        <pre className="wt-tool-detail-pre">{item.detail}</pre>
                                      ) : (
                                        <div className="wt-tool-detail-empty">暂无参数或返回详情</div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  }
                  if (block.type === 'error') {
                    return (
                      <div key={block.id} className="wt-error-card">
                        <Space size={6} style={{ marginBottom: 2 }}><AlertCircle size={12} /><strong>错误</strong></Space>
                        <div>{block.text}</div>
                      </div>
                    )
                  }
                  return <div key={block.id} className="wt-system-pill">{block.text}</div>
                })}
                {timelineBlocks.length === 0 && (
                  <div style={{ margin: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>暂无对话与工具执行记录。</div>
                )}
                <div ref={eventsEndRef} />
              </div>
            )}

            {inspectTask.currentSessionId && inspectTask.status !== 'merged' && (() => {
              const isTurnRunning =
                inspectTask.status === 'running' ||
                inspectTask.status === 'handing_off' ||
                inspectTask.status === 'verifying'
              return (
                <div style={{ display: 'flex', gap: 8 }}>
                  <Input
                    placeholder={
                      isTurnRunning
                        ? '子任务正在执行中，请等待本轮完成后再追问…'
                        : '向当前子任务原会话追加人工指令 / 验收反馈…'
                    }
                    value={followupText}
                    onChange={(e) => setFollowupText(e.target.value)}
                    onPressEnter={() => {
                      if (!isTurnRunning) void handleSendFollowup()
                    }}
                    disabled={sendingFollowup || isTurnRunning}
                  />
                  <Button
                    type="primary"
                    icon={<Send size={13} />}
                    loading={sendingFollowup}
                    disabled={isTurnRunning}
                    onClick={() => void handleSendFollowup()}
                  >
                    发送
                  </Button>
                </div>
              )
            })()}
          </div>
        )}
      </Drawer>
    </div>
  )
}
