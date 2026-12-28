import React, { useEffect, useState } from 'react'
import { Alert, AutoComplete, Button, Form, Input, Select, Space, Table, Tag, message } from 'antd'
import { Cpu, Plus, RefreshCw, Sparkles, Trash2, Zap } from 'lucide-react'
import type {
  AppSettings,
  MagpieDetectionResult,
  SupervisorProfile,
  SupervisorProvider
} from '@shared/types'

interface SupervisorViewProps {
  profiles: SupervisorProfile[]
  settings: AppSettings
  onRefresh: () => void
}

export const SupervisorView: React.FC<SupervisorViewProps> = ({
  profiles,
  settings,
  onRefresh
}) => {
  const [name, setName] = useState('')
  const [provider, setProvider] = useState<SupervisorProvider>('openai-compatible')
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [modelOptions, setModelOptions] = useState<Array<{ value: string }>>([])
  const [fetchingModels, setFetchingModels] = useState(false)
  const [saving, setSaving] = useState(false)
  const [magpieInfo, setMagpieInfo] = useState<MagpieDetectionResult | null>(null)

  useEffect(() => {
    void window.pirtenApi
      .detectMagpie()
      .then((info) => {
        if (info.installed) setMagpieInfo(info)
      })
      .catch(() => {})
  }, [])

  const defaultProfile = profiles.find((p) => p.isDefault) ?? profiles[0] ?? null

  const handleSelectMainProfile = async (profileId: string) => {
    try {
      await window.pirtenApi.updateSupervisor({ id: profileId, isDefault: true })
      await window.pirtenApi.dshSwitchModel({ profileId }).catch(() => {})
      onRefresh()
      message.success('已切换主决策模型并同步至原生 DSH 引擎。')
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSelectAuxProfile = async (val: string) => {
    const auxId = val === '__same__' ? null : val
    const auxProf = auxId ? profiles.find((p) => p.id === auxId) : null
    await window.pirtenApi.updateSettings({
      auxiliarySupervisorId: auxId,
      auxiliaryModel: auxProf ? auxProf.model : null
    })
    onRefresh()
    message.success(
      auxProf
        ? `已将辅助模型（标题生成 / 上下文压缩）设为 ${auxProf.name} · ${auxProf.model}`
        : '辅助模型已设为跟随主决策模型。'
    )
  }

  const handleFillMagpie = () => {
    if (!magpieInfo?.baseUrl) return
    setName('Magpie 本地网关')
    setProvider('openai-compatible')
    setBaseUrl(magpieInfo.baseUrl)
    setApiKey('')
    if (magpieInfo.models.length > 0) {
      setModelOptions(magpieInfo.models.map((m) => ({ value: m })))
      setModel(magpieInfo.models[0])
    }
    message.success('已填充 Magpie 本地网关配置，可在模型下拉框中切换模型后保存。')
  }

  const handleQuickAddMagpie = async () => {
    if (!magpieInfo?.baseUrl) return
    const chosenModel = magpieInfo.models[0] || model.trim()
    if (!chosenModel) {
      message.warning('Magpie 网关未返回可用模型，请先填充表单并手动输入模型名。')
      return
    }
    setSaving(true)
    try {
      await window.pirtenApi.createSupervisor({
        name: 'Magpie 本地网关',
        provider: 'openai-compatible',
        baseUrl: magpieInfo.baseUrl,
        apiKey: '',
        model: chosenModel,
        isDefault: true
      })
      onRefresh()
      message.success(`已一键接入 Magpie（模型：${chosenModel}）并设为默认调度 Agent。`)
    } finally {
      setSaving(false)
    }
  }

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) {
      message.warning('请先填写 Base URL 再拉取模型列表。')
      return
    }
    setFetchingModels(true)
    try {
      const res = await window.pirtenApi.fetchSupervisorModels({
        provider,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim()
      })
      if (res.ok && res.models.length > 0) {
        setModelOptions(res.models.map((m) => ({ value: m })))
        if (!model.trim()) setModel(res.models[0])
        message.success(`已拉取 ${res.models.length} 个可用模型。`)
      } else if (res.ok) {
        message.info('接口返回空模型列表，请手动输入模型名称。')
      } else {
        message.error(res.error ?? '拉取模型失败。')
      }
    } finally {
      setFetchingModels(false)
    }
  }

  const handleSave = async () => {
    if (!name.trim() || !baseUrl.trim() || !model.trim()) {
      message.warning('请完整填写配置名称、Base URL 和模型名称（API Key 可留空）。')
      return
    }
    setSaving(true)
    try {
      await window.pirtenApi.createSupervisor({
        name: name.trim(),
        provider,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim()
      })
      setName('')
      setApiKey('')
      onRefresh()
      message.success('调度 Agent 配置已保存（仅主进程可见，绝不透传给子 Agent）。')
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async (id: string) => {
    const res = await window.pirtenApi.testSupervisor(id)
    if (res.ok) message.success(`连接正常 · 模型 ${res.model} · ${res.latencyMs}ms`)
    else message.error(`连接失败：${res.error}`)
  }

  const hasMagpieProfile = profiles.some(
    (p) =>
      /magpie/i.test(p.name) ||
      /127\.0\.0\.1:3425|localhost:3425/i.test(p.baseUrl) ||
      (Boolean(magpieInfo?.baseUrl) && p.baseUrl.includes(magpieInfo!.baseUrl!))
  )

  return (
    <div className="page-scroll">
      <div className="page-head">
        <div>
          <h1>调度 Agent</h1>
          <p>配置原生工作台的主决策模型与辅助模型（标题生成 / 上下文压缩），API 密钥仅对主进程可见，绝不透传给子 Agent</p>
        </div>
      </div>

      {/* DSH-inspired Model Assignment Card */}
      <div className="panel-surface" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Cpu size={15} color="#818cf8" />
          <strong style={{ fontSize: 14 }}>模型分配（主决策 / 辅助模型）</strong>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
          <div className="cli-card" style={{ gap: 6 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>主决策模型</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              用于工作台任务拆解、派发、代码 Diff 验收与自动唤醒
            </div>
            <Select
              style={{ width: '100%', marginTop: 4 }}
              value={defaultProfile?.id}
              placeholder="请先添加下方模型供应商"
              disabled={profiles.length === 0}
              onChange={(v) => void handleSelectMainProfile(v)}
              options={profiles.map((p) => ({
                value: p.id,
                label: `${p.name} · ${p.model}`
              }))}
            />
          </div>

          <div className="cli-card" style={{ gap: 6 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>辅助模型（标题 / 压缩）</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              用于生成会话标题与执行 /compact 上下文压缩，默认跟随主模型
            </div>
            <Select
              style={{ width: '100%', marginTop: 4 }}
              value={settings.auxiliarySupervisorId ?? '__same__'}
              disabled={profiles.length === 0}
              onChange={(v) => void handleSelectAuxProfile(v)}
              options={[
                { value: '__same__', label: '跟随主决策模型（默认）' },
                ...profiles.map((p) => ({
                  value: p.id,
                  label: `${p.name} · ${p.model}`
                }))
              ]}
            />
          </div>
        </div>
      </div>

      {magpieInfo?.installed && !hasMagpieProfile && (
        <Alert
          type={magpieInfo.running ? 'success' : 'info'}
          showIcon
          icon={<Sparkles size={16} />}
          title={
            <span>
              检测到本机 <strong>Magpie</strong>{' '}
              {magpieInfo.version ? <Tag color="purple">{magpieInfo.version}</Tag> : null}
              {magpieInfo.running ? (
                <Tag color="green">网关运行中</Tag>
              ) : (
                <Tag color="orange">未启动网关</Tag>
              )}
            </span>
          }
          description={
            magpieInfo.running && magpieInfo.baseUrl
              ? `免密本地网关 ${magpieInfo.baseUrl}，已检测到 ${magpieInfo.models.length} 个模型。`
              : 'Magpie 已安装但网关尚未运行，请先启动 Magpie。'
          }
          action={
            magpieInfo.running && magpieInfo.baseUrl ? (
              <Space>
                <Button size="small" onClick={handleFillMagpie}>
                  填入表单
                </Button>
                <Button
                  size="small"
                  type="primary"
                  loading={saving}
                  onClick={() => void handleQuickAddMagpie()}
                >
                  一键接入并设为默认
                </Button>
              </Space>
            ) : undefined
          }
        />
      )}

      <div className="panel-surface" style={{ padding: 0, overflow: 'hidden' }}>
        <Table<SupervisorProfile>
          rowKey="id"
          dataSource={profiles}
          pagination={false}
          locale={{ emptyText: '尚未配置调度 Agent 模型，请点击上方一键接入 Magpie 或在下方添加。' }}
          columns={[
            {
              title: '名称',
              dataIndex: 'name',
              render: (v: string, p) => (
                <Space size={6}>
                  <span style={{ fontWeight: 500 }}>{v}</span>
                  {p.isDefault && <Tag color="blue" style={{ margin: 0 }}>主决策</Tag>}
                  {settings.auxiliarySupervisorId === p.id && <Tag color="purple" style={{ margin: 0 }}>辅助</Tag>}
                </Space>
              )
            },
            { title: '协议', dataIndex: 'provider', width: 148 },
            { title: '模型', dataIndex: 'model', render: (v: string) => <span className="mono">{v}</span> },
            { title: 'API Key', dataIndex: 'apiKeyMasked', width: 140, render: (v: string) => <span className="mono">{v}</span> },
            {
              title: '操作',
              width: 220,
              render: (_v, p) => (
                <Space size="small">
                  <Button size="small" icon={<Zap size={12} />} onClick={() => void handleTest(p.id)}>
                    测试
                  </Button>
                  {!p.isDefault && (
                    <Button size="small" onClick={() => void handleSelectMainProfile(p.id)}>
                      设为主模型
                    </Button>
                  )}
                  <Button
                    size="small"
                    danger
                    icon={<Trash2 size={12} />}
                    onClick={() => {
                      void window.pirtenApi.deleteSupervisor(p.id).then(onRefresh)
                    }}
                  />
                </Space>
              )
            }
          ]}
        />
      </div>

      <div className="panel-surface">
        <div style={{ fontWeight: 600, marginBottom: 14, fontSize: 14 }}>添加模型供应商</div>
        <Form layout="vertical">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <Form.Item label="配置名称" style={{ marginBottom: 8 }}>
              <Input
                placeholder="例如：DeepSeek / Claude / 本地网关"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="协议类型" style={{ marginBottom: 8 }}>
              <Select
                value={provider}
                onChange={(v) => setProvider(v)}
                options={[
                  { value: 'openai-compatible', label: 'OpenAI 兼容（/v1/chat/completions）' },
                  { value: 'anthropic', label: 'Anthropic（/v1/messages）' }
                ]}
              />
            </Form.Item>
            <Form.Item label="Base URL" style={{ marginBottom: 8 }}>
              <Input
                placeholder="https://api.openai.com/v1"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </Form.Item>
            <Form.Item label="API Key（本地/免密网关可留空）" style={{ marginBottom: 8 }}>
              <Input.Password
                placeholder="sk-...（可留空）"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </Form.Item>
          </div>
          <Form.Item label="模型名称" style={{ marginBottom: 12 }}>
            <Space.Compact style={{ width: '100%' }}>
              <AutoComplete
                style={{ width: '100%' }}
                options={modelOptions}
                value={model}
                onChange={(v) => setModel(v)}
                placeholder="点击右侧「获取模型」或直接输入模型 ID"
                filterOption={(inputValue, option) =>
                  (option?.value ?? '').toLowerCase().includes(inputValue.toLowerCase())
                }
              />
              <Button
                icon={<RefreshCw size={13} />}
                loading={fetchingModels}
                onClick={() => void handleFetchModels()}
              >
                获取模型
              </Button>
            </Space.Compact>
          </Form.Item>
          <Button type="primary" icon={<Plus size={14} />} loading={saving} onClick={() => void handleSave()}>
            保存供应商配置
          </Button>
        </Form>
      </div>
    </div>
  )
}
