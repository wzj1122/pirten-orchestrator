import React, { useEffect, useState } from 'react'
import { Minus, Square, Copy, X } from 'lucide-react'
import appIcon from '../assets/app-icon.png'

interface TitleBarProps {
  appVersion?: string
  activeWorkers: number
  totalCapacity: number
}

export const TitleBar: React.FC<TitleBarProps> = ({ appVersion, activeWorkers, totalCapacity }) => {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    void window.pirtenApi.windowIsMaximized().then(setMaximized)
  }, [])

  const handleToggleMax = async () => {
    const next = await window.pirtenApi.windowToggleMaximize()
    setMaximized(next)
  }

  return (
    <header className="titlebar" onDoubleClick={() => void handleToggleMax()}>
      <div className="titlebar-brand">
        <img
          src={appIcon}
          alt="Pirten Orchestrator"
          width={20}
          height={20}
          style={{ borderRadius: 5, display: 'block' }}
        />
        <span>Pirten Orchestrator</span>
        <span className="titlebar-badge">v{appVersion || '0.1.1-beta.1'}</span>
      </div>

      <div className="titlebar-center">
        <div className="titlebar-status">
          <span className={`titlebar-dot ${activeWorkers > 0 ? 'active' : ''}`} />
          <span>
            并发 {activeWorkers} / {totalCapacity}
          </span>
        </div>
      </div>

      <div className="titlebar-controls">
        <button
          type="button"
          className="win-btn"
          aria-label="最小化"
          onClick={() => void window.pirtenApi.windowMinimize()}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          className="win-btn"
          aria-label={maximized ? '还原' : '最大化'}
          onClick={() => void handleToggleMax()}
        >
          {maximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button
          type="button"
          className="win-btn close"
          aria-label="关闭"
          onClick={() => void window.pirtenApi.windowClose()}
        >
          <X size={14} />
        </button>
      </div>
    </header>
  )
}
