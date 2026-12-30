import React from 'react'
import { Button, Collapse, Modal, Space, Tabs, Tag } from 'antd'
import { ArrowRight, BookOpen, Bot, Compass, HelpCircle, KeyRound, MessageSquare, Settings } from 'lucide-react'

interface GuideModalProps {
  open: boolean
  onClose: () => void
  onNavigateTab: (tab: 'workspace' | 'accounts' | 'supervisor' | 'settings') => void
  onOpenOnboarding: () => void
}

export const GuideModal: React.FC<GuideModalProps> = ({
  open,
  onClose,
  onNavigateTab,
  onOpenOnboarding
}) => {
  const go = (tab: 'workspace' | 'accounts' | 'supervisor' | 'settings') => {
    onClose()
    onNavigateTab(tab)
  }

  return (
    <Modal
      open={open}
      title={
        <Space size={8}>
          <BookOpen size={17} color="#818cf8" />
          <span>Pirten Orchestrator 使用指南</span>
        </Space>
      }
      onCancel={onClose}
      footer={
        <Space>
          <Button
            icon={<Compass size={14} />}
            onClick={() => {
              onClose()
              onOpenOnboarding()
            }}
          >
            重新运行新手引导
          </Button>
          <Button type="primary" onClick={onClose}>
            知道了
          </Button>
        </Space>
      }
      width={680}
    >
      <Tabs
        defaultActiveKey="flow"
        items={[
          {
            key: 'flow',
            label: '30 秒看懂原理',
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                  这个软件是一个<strong>「大脑指挥 + 多账号干活」</strong>的编程工作台。最容易混淆的地方是：
                  <strong>「调度 Agent（大脑）」和「Pirten 多账号池（干活主力）」是两套独立配置</strong>。
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                  {[
                    { step: '1', title: '你提需求', desc: '在工作台输入开发目标和项目目录', icon: <MessageSquare size={15} color="#818cf8" /> },
                    { step: '2', title: '大脑拆任务', desc: '调度 Agent 用你自己的模型（或 Magpie 非 Pirten 模型）拆分模块', icon: <Bot size={15} color="#c084fc" /> },
                    { step: '3', title: 'Pirten 写代码', desc: '自动派发给多账号池里的官方 Codex / OpenCode / Gemini CLI 并发开发', icon: <KeyRound size={15} color="#4ade80" /> },
                    { step: '4', title: '验收并合并', desc: '自动检查轮数、Diff 和测试，达标后合并回主分支', icon: <Settings size={15} color="#60a5fa" /> }
                  ].map((item) => (
                    <div
                      key={item.step}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-subtle)',
                        background: 'rgba(255,255,255,0.02)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6
                      }}
                    >
                      <Space size={6}>
                        <Tag color="blue" style={{ margin: 0, fontSize: 10.5 }}>步骤 {item.step}</Tag>
                        {item.icon}
                      </Space>
                      <strong style={{ fontSize: 13 }}>{item.title}</strong>
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>{item.desc}</span>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
                  <Button size="small" type="primary" onClick={() => go('accounts')}>
                    去接入 Pirten 账号池 <ArrowRight size={12} />
                  </Button>
                  <Button size="small" onClick={() => go('supervisor')}>
                    去配置调度 Agent <ArrowRight size={12} />
                  </Button>
                  <Button size="small" onClick={() => go('settings')}>
                    去调整工作区目录 <ArrowRight size={12} />
                  </Button>
                </div>
              </div>
            )
          },
          {
            key: 'faq',
            label: (
              <Space size={4}>
                <HelpCircle size={13} />
                <span>常见问题 FAQ</span>
              </Space>
            ),
            children: (
              <Collapse
                ghost
                defaultActiveKey={['1', '2']}
                items={[
                  {
                    key: '1',
                    label: '为什么不能直接用 Pirten 账号当调度 Agent？',
                    children: (
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                        Pirten 规则要求「仅使用官方编程客户端执行代码任务」。调度 Agent 负责拆解任务和看 Diff，必须使用你自己的 API（如 DeepSeek、OpenAI 兼容接口、Anthropic 或 Magpie 里的非 Pirten 模型），这样既合规又不会拉低通过率。
                      </div>
                    )
                  },
                  {
                    key: '2',
                    label: '我有 Magpie，应该怎么填调度 Agent 和 Pirten 账号？',
                    children: (
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                        1) <strong>调度 Agent</strong>：在「调度 Agent」页点击「从 Magpie 添加模型」，挑选一个<strong>非 pirten-* 开头</strong>的模型（如 DeepSeek）即可，还可以再追加备用模型做容错冷却。<br />
                        2) <strong>Pirten 账号池</strong>：直接在软件左侧「多账号池」登录/注册 Pirten 账号，软件会自动同步 API Key 与通过率策略，无需手动往 Magpie 里抄 Key。
                      </div>
                    )
                  },
                  {
                    key: '3',
                    label: '新手引导第 5 步显示「已初始化」而不是「运行中」正常吗？',
                    children: (
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                        完全正常。如果还没配置调度 Agent 模型，软件会先初始化好隔离的 DSH 目录和 pirten-mcp 工具；你去「调度 Agent」配置好任意一个主决策模型后，引擎会自动启动。
                      </div>
                    )
                  },
                  {
                    key: '4',
                    label: '遇到 HTTP 403 或某个调度模型挂了怎么办？',
                    children: (
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                        • <strong>Pirten 接口 HTTP 403</strong>：通常是本地代理节点或防火墙触发站点风控，切换稳定代理节点或直连网络后重试即可。<br />
                        • <strong>调度模型 429 / 5xx / 超时</strong>：在「调度 Agent」的主决策/辅助模型队列里多加几个模型，遇到异常会自动冷却并静默切换到下一顺位模型继续执行。
                      </div>
                    )
                  }
                ]}
              />
            )
          }
        ]}
      />
    </Modal>
  )
}
