import React from 'react'
import ReactDOM from 'react-dom/client'
import '@ant-design/v5-patch-for-react-19'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import { ConfigProvider, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import App from './App'
import './styles.css'

const FONT_SANS =
  "'Inter Variable', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif"
const FONT_MONO =
  "'JetBrains Mono Variable', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#6366f1',
          colorPrimaryHover: '#818cf8',
          colorPrimaryActive: '#4f46e5',
          colorInfo: '#6366f1',
          colorSuccess: '#22c55e',
          colorWarning: '#f59e0b',
          colorError: '#ef4444',
          colorBgBase: '#0b0c0f',
          colorBgLayout: '#0b0c0f',
          colorBgContainer: '#14161e',
          colorBgElevated: '#1b1e28',
          colorBorder: 'rgba(255, 255, 255, 0.09)',
          colorBorderSecondary: 'rgba(255, 255, 255, 0.06)',
          colorText: '#f3f4f6',
          colorTextSecondary: '#9ca3af',
          colorTextTertiary: '#6b7280',
          colorFillQuaternary: 'rgba(255, 255, 255, 0.03)',
          colorFillTertiary: 'rgba(255, 255, 255, 0.055)',
          fontFamily: FONT_SANS,
          fontFamilyCode: FONT_MONO,
          borderRadius: 8,
          borderRadiusLG: 12,
          borderRadiusSM: 6,
          fontSize: 13,
          controlHeight: 34,
          controlHeightSM: 28,
          controlHeightLG: 40,
          motionDurationMid: '0.16s',
          motionDurationFast: '0.12s'
        },
        components: {
          Button: {
            controlHeight: 34,
            controlHeightSM: 28,
            controlHeightLG: 40,
            fontWeight: 500,
            paddingInline: 14,
            paddingInlineSM: 10,
            paddingInlineLG: 18,
            borderRadius: 8,
            borderRadiusSM: 7,
            borderRadiusLG: 9,
            primaryShadow: '0 1px 2px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
            defaultShadow: '0 1px 2px rgba(0, 0, 0, 0.2)',
            defaultBg: 'rgba(255, 255, 255, 0.04)',
            defaultHoverBg: 'rgba(255, 255, 255, 0.08)',
            defaultActiveBg: 'rgba(255, 255, 255, 0.06)',
            defaultBorderColor: 'rgba(255, 255, 255, 0.11)',
            defaultHoverBorderColor: 'rgba(255, 255, 255, 0.18)',
            defaultColor: '#e5e7eb'
          },
          Input: {
            controlHeight: 34,
            controlHeightSM: 28,
            colorBgContainer: '#101219',
            hoverBorderColor: 'rgba(99, 102, 241, 0.55)',
            activeBorderColor: '#6366f1',
            activeShadow: '0 0 0 2px rgba(99, 102, 241, 0.22)'
          },
          InputNumber: {
            controlHeight: 34,
            controlHeightSM: 28,
            colorBgContainer: '#101219',
            hoverBorderColor: 'rgba(99, 102, 241, 0.55)',
            activeBorderColor: '#6366f1'
          },
          Select: {
            controlHeight: 34,
            controlHeightSM: 28,
            colorBgContainer: '#101219',
            optionSelectedBg: 'rgba(99, 102, 241, 0.18)'
          },
          Table: {
            headerBg: '#11131a',
            headerColor: '#9ca3af',
            headerSplitColor: 'rgba(255, 255, 255, 0.06)',
            rowHoverBg: 'rgba(255, 255, 255, 0.028)',
            borderColor: 'rgba(255, 255, 255, 0.06)',
            cellPaddingBlock: 12,
            cellPaddingInline: 14,
            fontSize: 12.5
          },
          Drawer: {
            colorBgElevated: '#11131a',
            footerPaddingBlock: 12,
            footerPaddingInline: 18
          },
          Modal: {
            contentBg: '#151822',
            headerBg: '#151822',
            titleFontSize: 15
          },
          Tag: {
            borderRadiusSM: 6,
            defaultBg: 'rgba(255, 255, 255, 0.05)',
            defaultColor: '#d1d5db'
          },
          Segmented: {
            trackBg: '#0c0e13',
            itemSelectedBg: '#1e2230',
            itemSelectedColor: '#f3f4f6',
            itemColor: '#9ca3af',
            itemHoverColor: '#e5e7eb',
            trackPadding: 3
          },
          Alert: {
            borderRadiusLG: 10
          },
          Steps: {
            colorPrimary: '#6366f1',
            navArrowColor: '#4b5563'
          },
          Switch: {
            colorTextQuaternary: 'rgba(255, 255, 255, 0.16)'
          },
          Tooltip: {
            colorBgSpotlight: '#222634',
            borderRadius: 7
          }
        }
      }}
    >
      <App />
    </ConfigProvider>
  </React.StrictMode>
)
