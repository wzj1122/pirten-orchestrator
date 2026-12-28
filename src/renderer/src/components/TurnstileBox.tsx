import React, { useEffect, useRef, useState } from 'react'
import { CheckCircle2, RefreshCw } from 'lucide-react'
import { Button, Spin } from 'antd'

interface TurnstileBoxProps {
  mode: 'login' | 'register'
  onToken: (token: string) => void
}

interface ElectronWebviewElement extends HTMLElement {
  src: string
  reload(): void
  insertCSS(css: string): Promise<string>
  executeJavaScript(code: string): Promise<unknown>
}

/**
 * Embeds only the Cloudflare Turnstile verification widget from free.pirten.com
 * inside our native Login/Register drawer (no external webpage flash).
 * Keeps the webview visually masked (`opacity: 0`) behind a dark loading placeholder
 * until the Turnstile host is isolated and repainted, then fades it in cleanly.
 */
export const TurnstileBox: React.FC<TurnstileBoxProps> = ({ mode, onToken }) => {
  const webviewRef = useRef<ElectronWebviewElement | null>(null)
  const [verified, setVerified] = useState(false)
  const [ready, setReady] = useState(false)
  const [nonce, setNonce] = useState(0)

  const targetUrl =
    mode === 'register'
      ? `https://free.pirten.com/register?v=${nonce}`
      : `https://free.pirten.com/login?v=${nonce}`

  const partition = `turnstile-${mode}-${nonce}`

  useEffect(() => {
    const wv = webviewRef.current
    if (!wv) return

    let disposed = false
    setReady(false)

    const isolateScript = `
      new Promise((resolve) => {
        const applyIsolation = () => {
          const respInput = document.querySelector('input[name="cf-turnstile-response"]');
          const cfIframe = document.querySelector('iframe[src*="challenges.cloudflare.com"]');
          const candidate =
            (respInput && respInput.parentElement) ||
            (cfIframe && cfIframe.parentElement) ||
            document.querySelector('.cf-turnstile, [data-sitekey]');

          if (!candidate) return false;

          document.querySelectorAll('[data-pirten-ts-root],[data-pirten-ts-anc]').forEach((el) => {
            el.removeAttribute('data-pirten-ts-root');
            el.removeAttribute('data-pirten-ts-anc');
          });

          candidate.setAttribute('data-pirten-ts-root', '1');
          let cur = candidate.parentElement;
          while (cur && cur !== document.documentElement) {
            cur.setAttribute('data-pirten-ts-anc', '1');
            cur = cur.parentElement;
          }

          let styleEl = document.getElementById('pirten-ts-isolate-style');
          if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'pirten-ts-isolate-style';
            document.head.appendChild(styleEl);
          }
          styleEl.textContent = \`
            html, body {
              background: #101014 !important;
              overflow: hidden !important;
              margin: 0 !important;
              padding: 0 !important;
              width: 100vw !important;
              height: 100vh !important;
            }
            body * {
              visibility: hidden;
            }
            [data-pirten-ts-anc="1"] {
              visibility: visible !important;
              background: transparent !important;
              border: none !important;
              box-shadow: none !important;
              padding: 0 !important;
              margin: 0 !important;
              position: static !important;
              transform: none !important;
              overflow: visible !important;
            }
            [data-pirten-ts-root="1"],
            [data-pirten-ts-root="1"] * {
              visibility: visible !important;
            }
            [data-pirten-ts-root="1"] {
              position: fixed !important;
              top: 6px !important;
              left: 4px !important;
              z-index: 2147483647 !important;
              width: 304px !important;
              min-height: 68px !important;
              background: #101014 !important;
              display: flex !important;
              align-items: center !important;
              justify-content: flex-start !important;
            }
          \`;
          return true;
        };

        const finish = (ok) => {
          setTimeout(() => resolve(ok), 180);
        };

        if (applyIsolation()) {
          finish(true);
          return;
        }

        const observer = new MutationObserver(() => {
          if (applyIsolation()) {
            observer.disconnect();
            clearInterval(retryTimer);
            finish(true);
          }
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });

        const retryTimer = setInterval(() => {
          if (applyIsolation()) {
            clearInterval(retryTimer);
            observer.disconnect();
            finish(true);
          }
        }, 200);

        setTimeout(() => {
          clearInterval(retryTimer);
          observer.disconnect();
          finish(false);
        }, 15000);
      });
    `

    const onDomReady = () => {
      void wv.insertCSS(`
        html, body {
          background: #101014 !important;
          overflow: hidden !important;
          margin: 0 !important;
          padding: 0 !important;
        }
      `)
      void wv
        .executeJavaScript(isolateScript)
        .then(() => {
          if (!disposed) setReady(true)
        })
        .catch(() => {
          if (!disposed) setReady(true)
        })
    }

    wv.addEventListener('dom-ready', onDomReady)

    const timer = setInterval(() => {
      void wv
        .executeJavaScript(
          `(() => {
            const el = document.querySelector('input[name="cf-turnstile-response"]');
            return el && el.value ? el.value : '';
          })()`
        )
        .then((val) => {
          if (typeof val === 'string' && val.length > 10) {
            setVerified(true)
            setReady(true)
            onToken(val)
          }
        })
        .catch(() => {})
    }, 900)

    return () => {
      disposed = true
      wv.removeEventListener('dom-ready', onDomReady)
      clearInterval(timer)
    }
  }, [nonce, onToken])

  const handleRefresh = () => {
    setVerified(false)
    setReady(false)
    onToken('')
    setNonce((n) => n + 1)
  }

  return (
    <div className="turnstile-shell">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span
          style={{
            fontSize: 12,
            color: verified ? '#4ade80' : '#a1a1aa',
            display: 'flex',
            alignItems: 'center',
            gap: 6
          }}
        >
          {verified ? (
            <>
              <CheckCircle2 size={14} /> 人机验证已完成
            </>
          ) : ready ? (
            '请在下方完成 Cloudflare 人机验证'
          ) : (
            '正在准备人机验证...'
          )}
        </span>
        <Button type="text" size="small" icon={<RefreshCw size={12} />} onClick={handleRefresh}>
          刷新
        </Button>
      </div>
      <div style={{ position: 'relative', width: '100%', height: 86 }}>
        {!ready && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: '#101014',
              borderRadius: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              color: '#71717a',
              fontSize: 12,
              zIndex: 2
            }}
          >
            <Spin size="small" />
            <span>正在加载 Cloudflare 验证组件...</span>
          </div>
        )}
        <webview
          key={`${mode}-${nonce}`}
          ref={webviewRef as React.RefObject<HTMLElement>}
          src={targetUrl}
          partition={partition}
          className="turnstile-webview"
          style={{
            opacity: ready ? 1 : 0,
            pointerEvents: ready ? 'auto' : 'none',
            transition: 'opacity 0.2s ease'
          }}
        />
      </div>
    </div>
  )
}
