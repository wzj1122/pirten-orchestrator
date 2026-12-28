import React, { useEffect, useMemo, useState } from 'react'
import { Alert, Button, Checkbox, Drawer, Form, Input, Space, Tabs, Typography, message } from 'antd'
import { Github, ShieldCheck } from 'lucide-react'
import type { PirtenAuthConfig, PirtenPublicSettings } from '@shared/types'
import { TurnstileBox } from './TurnstileBox'

interface PirtenAuthDrawerProps {
  open: boolean
  initialMode: 'login' | 'register'
  accountId?: string
  initialEmail?: string
  hasSavedPassword?: boolean
  onClose: () => void
  onSuccess: (note: string) => void
}

export const PirtenAuthDrawer: React.FC<PirtenAuthDrawerProps> = ({
  open,
  initialMode,
  accountId,
  initialEmail,
  hasSavedPassword,
  onClose,
  onSuccess
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode)
  const [submitting, setSubmitting] = useState(false)
  const [sendingCode, setSendingCode] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [authConfig, setAuthConfig] = useState<PirtenAuthConfig | null>(null)
  const [publicSettings, setPublicSettings] = useState<PirtenPublicSettings | null>(null)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [useSavedPassword, setUseSavedPassword] = useState(false)
  const [verifyCode, setVerifyCode] = useState('')
  const [birthYm, setBirthYm] = useState('')
  const [consentAuthorized, setConsentAuthorized] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [errorText, setErrorText] = useState<string | null>(null)

  useEffect(() => {
    setMode(initialMode)
    setErrorText(null)
    setTurnstileToken('')
    if (open) {
      setEmail(initialEmail ?? '')
      setPassword('')
      setUseSavedPassword(Boolean(accountId && hasSavedPassword))
      setVerifyCode('')
    }
  }, [initialMode, initialEmail, accountId, hasSavedPassword, open])

  useEffect(() => {
    if (!open) return
    void window.pirtenApi
      .getPirtenAuthConfig()
      .then(setAuthConfig)
      .catch(() => {})
    void window.pirtenApi
      .getPirtenPublicSettings()
      .then(setPublicSettings)
      .catch(() => {})
  }, [open])

  useEffect(() => {
    if (countdown <= 0) return
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [countdown])

  const eligibility = useMemo(() => {
    const trimmed = email.trim().toLowerCase()
    if (!trimmed || !authConfig) return null
    const at = trimmed.lastIndexOf('@')
    if (at <= 0 || at === trimmed.length - 1) return null
    const domain = trimmed.slice(at + 1)
    if (authConfig.allowedRegistrationEmailDomains.includes(domain)) {
      return {
        eligible: true,
        needsGithub: authConfig.githubRequired,
        reason: authConfig.githubRequired
          ? `支持 @${domain}，需先绑定老 GitHub（≥${authConfig.githubMinAccountAgeDays}天 / ≥${authConfig.githubMinPublicRepos}公开仓 / ≥${authConfig.githubMinRepoAgeDays}天原创非空仓）。`
          : `支持 @${domain}，可直接获取验证码。`
      }
    }
    if (authConfig.foreignEduEnabled && domain.endsWith('.edu')) {
      return {
        eligible: true,
        needsGithub: false,
        reason: `海外教育邮箱 @${domain} 可直接获取验证码，无需 GitHub。`
      }
    }
    return {
      eligible: false,
      needsGithub: false,
      reason: `不支持 @${domain}（仅支持海外认证 .edu 或指定主流海外邮箱 + GitHub）。`
    }
  }, [email, authConfig])

  const handleLogin = async () => {
    setErrorText(null)
    if (!email.trim() || (!useSavedPassword && !password)) {
      setErrorText(useSavedPassword ? '请填写邮箱。' : '请填写邮箱和密码。')
      return
    }
    setSubmitting(true)
    try {
      const res = await window.pirtenApi.directLoginPirten({
        email: email.trim(),
        password: useSavedPassword ? undefined : password,
        useSavedPassword,
        turnstileToken: turnstileToken || undefined,
        accountId
      })
      if (res.ok) {
        onSuccess(res.strategyNote ?? '已登录并自动同步 API Key 与策略。')
        onClose()
      } else {
        setErrorText(res.error ?? '登录失败。')
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSendCode = async () => {
    setErrorText(null)
    if (!email.trim()) {
      setErrorText('请先填写邮箱地址。')
      return
    }
    if (publicSettings?.turnstileEnabled && !turnstileToken) {
      setErrorText('请先完成下方人机验证后再发送验证码。')
      return
    }
    setSendingCode(true)
    try {
      const res = await window.pirtenApi.sendPirtenVerifyCode({
        email: email.trim(),
        turnstileToken: turnstileToken || undefined
      })
      setCountdown(res.countdown || 60)
      message.success('验证码已发送，请查收邮箱（含垃圾箱）。')
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err))
    } finally {
      setSendingCode(false)
    }
  }

  const handleRegister = async () => {
    setErrorText(null)
    if (!email.trim() || !password || !verifyCode.trim()) {
      setErrorText('请填写邮箱、密码和邮箱验证码。')
      return
    }
    if (!/^\d{4}-\d{2}$/.test(birthYm.trim())) {
      setErrorText('请填写出生年月，格式为 YYYY-MM（例如 2005-12）。')
      return
    }
    if (!consentAuthorized) {
      setErrorText('请先阅读上方告知内容并勾选同意授权自动确认。')
      return
    }
    setSubmitting(true)
    try {
      const res = await window.pirtenApi.directRegisterPirten({
        email: email.trim(),
        password,
        verifyCode: verifyCode.trim(),
        birthYm: birthYm.trim(),
        consentAuthorized,
        turnstileToken: turnstileToken || undefined
      })
      if (res.ok) {
        onSuccess(res.strategyNote ?? '注册并签署协议成功，已自动创建并同步 API Key。')
        onClose()
      } else {
        setErrorText(res.error ?? '注册失败。')
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Drawer
      title={
        accountId && mode === 'login'
          ? '重新登录 Pirten 账号'
          : 'Pirten 账号登录 / 注册（原生直连）'
      }
      open={open}
      onClose={onClose}
      width={480}
      destroyOnClose
    >
      <Tabs
        activeKey={mode}
        onChange={(k) => {
          setMode(k as 'login' | 'register')
          setErrorText(null)
        }}
        items={[
          { key: 'login', label: '登录已有账号' },
          { key: 'register', label: '注册新账号' }
        ]}
      />

      {accountId && mode === 'login' && (
        <Alert
          type="info"
          showIcon
          message="重新登录将刷新 API Key、Gemini 密钥以及后台自动续期令牌。"
          style={{ marginBottom: 14 }}
        />
      )}

      {errorText && (
        <Alert type="error" showIcon message={errorText} style={{ marginBottom: 14 }} />
      )}

      {mode === 'login' ? (
        <Form layout="vertical" onFinish={() => void handleLogin()}>
          <Form.Item label="邮箱" required>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              autoComplete="email"
            />
          </Form.Item>
          <Form.Item label="密码" required>
            {useSavedPassword ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 12px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle, #27272a)',
                  background: 'var(--bg-elevated, #18181b)',
                  fontSize: 12.5,
                  color: 'var(--text-secondary, #a1a1aa)'
                }}
              >
                <span>已加密保存密码，完成人机验证后即可直接登录</span>
                <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setUseSavedPassword(false)}>
                  修改密码
                </Button>
              </div>
            ) : (
              <div>
                <Input.Password
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  autoComplete="current-password"
                />
                {accountId && hasSavedPassword && (
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0, marginTop: 4 }}
                    onClick={() => {
                      setPassword('')
                      setUseSavedPassword(true)
                    }}
                  >
                    使用已保存密码
                  </Button>
                )}
              </div>
            )}
          </Form.Item>

          {publicSettings?.turnstileEnabled && (
            <Form.Item label="人机验证">
              <TurnstileBox mode="login" onToken={setTurnstileToken} />
            </Form.Item>
          )}

          <Button type="primary" htmlType="submit" block loading={submitting}>
            {useSavedPassword ? '使用已存密码登录并同步' : '登录并自动同步 API Key 与策略'}
          </Button>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12 }}>
            全程在软件内直连 Pirten 接口，不打开外部网页；登录成功后自动抓取完整 API Key、通过率与并发限制并应用对应策略。
          </Typography.Paragraph>
        </Form>
      ) : (
        <Form layout="vertical" onFinish={() => void handleRegister()}>
          <Alert
            type="info"
            showIcon
            icon={<ShieldCheck size={16} />}
            message="注册前告知（协议自动确认说明）"
            description={
              <div style={{ fontSize: 12, lineHeight: 1.5 }}>
                激活账号需签署 Pirten 数据授权协议（4 项授权）：脱敏后的编程对话将用于模型训练与有偿第三方许可、跨境存储于 OVH（法/美），仅限年满 18 周岁的非工作个人项目使用，严禁提交公司代码与真实密钥。你在下方填写出生年月并勾选授权后，软件将自动为你完成协议签署并创建默认 API Key。
              </div>
            }
            style={{ marginBottom: 14 }}
          />

          <Form.Item label="注册邮箱" required>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@gmail.com 或 name@mit.edu"
            />
            {eligibility && (
              <div
                style={{
                  fontSize: 11.5,
                  marginTop: 5,
                  color: !eligibility.eligible
                    ? '#f87171'
                    : eligibility.needsGithub
                      ? '#fbbf24'
                      : '#4ade80'
                }}
              >
                {eligibility.reason}
              </div>
            )}
          </Form.Item>

          {eligibility?.needsGithub && (
            <Form.Item>
              <Button
                icon={<Github size={14} />}
                block
                onClick={() => void window.pirtenApi.openGithubBind()}
              >
                先绑定符合条件的 GitHub 账号
              </Button>
            </Form.Item>
          )}

          <Form.Item label="设置密码（至少 6 位）" required>
            <Input.Password
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位字符"
            />
          </Form.Item>

          <Form.Item label="出生年月（格式 YYYY-MM，用于年满 18 周岁核验）" required>
            <Input
              value={birthYm}
              onChange={(e) => setBirthYm(e.target.value)}
              placeholder="例如 2005-12"
            />
          </Form.Item>

          {publicSettings?.turnstileEnabled && (
            <Form.Item label="人机验证">
              <TurnstileBox mode="register" onToken={setTurnstileToken} />
            </Form.Item>
          )}

          <Form.Item label="邮箱验证码" required>
            <Space.Compact style={{ width: '100%' }}>
              <Input
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                placeholder="6 位数字验证码"
              />
              <Button
                loading={sendingCode}
                disabled={countdown > 0}
                onClick={() => void handleSendCode()}
              >
                {countdown > 0 ? `${countdown}s 后重试` : '发送验证码'}
              </Button>
            </Space.Compact>
          </Form.Item>

          <Form.Item>
            <Checkbox
              checked={consentAuthorized}
              onChange={(e) => setConsentAuthorized(e.target.checked)}
            >
              <span style={{ fontSize: 12 }}>
                我已阅读上述告知内容，年满 18 周岁，并授权软件使用所填出生年月自动确认签署 Pirten 协议
              </span>
            </Checkbox>
          </Form.Item>

          <Button type="primary" htmlType="submit" block loading={submitting}>
            完成注册、自动签署协议并同步 Key
          </Button>
        </Form>
      )}
    </Drawer>
  )
}
