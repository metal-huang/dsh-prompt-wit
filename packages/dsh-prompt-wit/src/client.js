/**
 * 妙思 Prompt Wit — Client half.
 *
 * 在输入框右侧（提交按钮前）渲染一个「妙思」按钮，驱动一次 Host 润色调用。
 *
 * - 左键：润色当前草稿；右键（或 Shift+F10）：切换风格（平衡 / 精简 / 详细 / 代码），
 *   选择持久化在 localStorage，默认「平衡」。
 * - 草稿为空且无改写结果时不显示；生成中显示转圈，再点一次取消并恢复原文；
 * - 成功后按钮变回退箭头，原文本一键可回；编辑过改写文本则备份失效；
 * - 失败不改动草稿，原因写在 tooltip。
 *
 * 模型不在这里选：Host 直接读会话自身的 durable modelSelection / requestHeader，
 * 所以旁路调用用的就是这段会话本来在用的模型与完整上下文前缀（从而命中缓存）。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-prompt-wit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'promptWit'
    const ROUTE = '/dsh-prompt-wit/polish'
    /** 所选风格跨刷新保留。 */
    const STYLE_KEY = 'dsh-prompt-wit.style'
    /** 菜单顺序；第一项为默认。 */
    const STYLE_ORDER = ['balanced', 'concise', 'detailed', 'code']
    /** 所选补全方式（A 两步 / B 一步）跨刷新保留。 */
    const MODE_KEY = 'dsh-prompt-wit.mode'
    /** 补全方式顺序；第一项为默认（两步）。 */
    const MODE_ORDER = ['two-step', 'one-step']
    /** 风格说明悬浮框的 id（供菜单项 aria-describedby 指向）。 */
    const POPOVER_ID = 'dsh-pw-style-info'
    /** 「可编辑预览条」（功能 A）开关的存储键；默认关。 */
    const PREVIEW_KEY = 'dsh-prompt-wit.previewDock'
    /**
     * 跨组件极简发布订阅：PolishButton 成功后把结果放这里，PreviewDock 订阅消费。
     * value = { sessionId, original, text } | null。
     */
    const previewBus = {
      value: null,
      subs: new Set(),
      set(v) {
        this.value = v
        this.subs.forEach((f) => f())
      },
      subscribe(f) {
        this.subs.add(f)
        return () => this.subs.delete(f)
      },
    }

    const CSS = `
.dsh-pw-wrap { position: relative; display: inline-flex; align-items: center; }
.dsh-pw-button {
  display: flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; padding: 0; border: none; border-radius: 50%;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}
.dsh-pw-button:hover:not(:disabled) { background-color: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
.dsh-pw-button:active:not(:disabled) { opacity: 0.8; }
.dsh-pw-button:disabled { opacity: 0.7; cursor: not-allowed; color: var(--dsw-alias-label-tertiary); }
.dsh-pw-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-pw-button[data-state="loading"] { cursor: default; }
.dsh-pw-button[data-state="revert"] { color: var(--dsw-alias-label-tertiary); }
.dsh-pw-button > svg { width: 16px; height: 16px; flex-shrink: 0; }
.dsh-pw-spinner { display: flex; align-items: center; justify-content: center; animation: dsh-pw-spin 1s linear infinite; }
.dsh-pw-spinner > svg { width: 16px; height: 16px; }
@keyframes dsh-pw-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.dsh-pw-menu {
  position: absolute; right: 0; bottom: calc(100% + 8px); z-index: 1100;
  display: flex; flex-direction: column; gap: 2px; min-width: 168px; padding: 4px;
  border: 0; border-radius: var(--dsw-radius-lg, 16px);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-overlay));
  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));
  color: var(--dsw-alias-label-primary);
  box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
}
.dsh-pw-menu-title { padding: 6px 8px 2px; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; white-space: nowrap; }
.dsh-pw-item {
  display: flex; align-items: center; gap: 6px; padding: 6px 8px; border: 0; border-radius: var(--dsw-radius-md, 12px);
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px;
  line-height: 18px; text-align: left; white-space: nowrap; cursor: pointer;
}
.dsh-pw-item:hover { background-color: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
.dsh-pw-item[aria-checked="true"] { color: var(--dsw-alias-brand-primary); }
.dsh-pw-check { width: 14px; flex: none; text-align: center; }
.dsh-pw-popover {
  position: absolute; z-index: 1200; width: 232px; padding: 8px 10px;
  border: 0; border-radius: var(--dsw-radius-lg, 16px);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-overlay));
  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));
  color: var(--dsw-alias-label-secondary);
  font-size: 12px; line-height: 16px; pointer-events: none;
  box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
}
.dsh-pw-popover-left { right: calc(100% + 8px); }
.dsh-pw-popover-right { left: calc(100% + 8px); }
.dsh-pw-popover-head { display: flex; align-items: baseline; gap: 6px; margin-bottom: 4px; }
.dsh-pw-popover-title { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dsh-pw-popover-lv {
  margin-left: auto; padding: 0 6px; border-radius: 999px; font-size: 11px; line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-interactive-bg-hover));
}
.dsh-pw-popover-desc { margin: 0 0 4px; }
.dsh-pw-popover-mag { margin: 0; color: var(--dsw-alias-label-tertiary); }
.dsh-pw-preview {
  display: flex; flex-direction: column; gap: 6px; width: 100%; box-sizing: border-box;
  margin-bottom: 4px; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
}
.dsh-pw-preview-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dsh-pw-preview-title { font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.dsh-pw-preview-tabs { display: flex; gap: 4px; flex: none; }
.dsh-pw-tab {
  padding: 2px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px;
  background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px;
  cursor: pointer;
}
.dsh-pw-tab[aria-pressed="true"] { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.dsh-pw-preview-text {
  width: 100%; box-sizing: border-box; min-height: 76px; max-height: 360px; resize: vertical;
  overflow: auto; padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; line-height: 18px;
}
.dsh-pw-preview-md { max-height: 360px; overflow: auto; font-size: 13px; line-height: 1.55; color: var(--dsw-alias-label-primary); }
.dsh-pw-md-h { font-weight: 600; margin: 4px 0 2px; }
.dsh-pw-md-p { margin: 0 0 6px; }
.dsh-pw-md-li { margin: 0 0 2px; }
.dsh-pw-md-pre {
  margin: 0 0 6px; padding: 8px; overflow: auto; border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.06)); font-size: 12px;
}
.dsh-pw-preview-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.dsh-pw-btn {
  padding: 4px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px;
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px;
  cursor: pointer;
}
.dsh-pw-btn:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
.dsh-pw-btn-primary { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.dsh-pw-settings { display: flex; flex-direction: column; gap: 6px; padding: 8px 0; }
.dsh-pw-settings-title { margin: 0 0 2px; font-size: 14px; color: var(--dsw-alias-label-primary); }
.dsh-pw-settings label { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--dsw-alias-label-primary); cursor: pointer; }
.dsh-pw-settings-hint { font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
`

    /** 「妙思」图标：一笔星芒，取「妙/思」的灵光意。 */
    function SparkIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': true },
        h('path', {
          fill: 'currentColor',
          d: 'M8 1.2c.28 0 .52.19.58.46l.72 3.15c.12.53.54.95 1.07 1.07l3.15.72a.6.6 0 0 1 0 1.17l-3.15.72a1.6 1.6 0 0 0-1.07 1.07l-.72 3.15a.6.6 0 0 1-1.17 0l-.72-3.15a1.6 1.6 0 0 0-1.07-1.07l-3.15-.72a.6.6 0 0 1 0-1.17l3.15-.72A1.6 1.6 0 0 0 6.7 4.81l.72-3.15A.6.6 0 0 1 8 1.2Z',
        }),
        h('path', {
          fill: 'currentColor',
          fillOpacity: '0.65',
          d: 'M12.6 10.4c.13 0 .24.09.27.21l.3 1.3c.05.22.22.39.44.44l1.3.3a.28.28 0 0 1 0 .55l-1.3.3a.68.68 0 0 0-.44.44l-.3 1.3a.28.28 0 0 1-.55 0l-.3-1.3a.68.68 0 0 0-.44-.44l-1.3-.3a.28.28 0 0 1 0-.55l1.3-.3c.22-.05.39-.22.44-.44l.3-1.3a.28.28 0 0 1 .27-.21Z',
        }),
      )
    }

    /** 回退图标：逆时针箭头。 */
    function RevertIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M3 7.5C3 7.5 4.5 4 8 4C11.5 4 13 7 13 8.5C13 10 11.5 12 8 12C5.5 12 4.27 10.77 3.5 10',
          stroke: 'currentColor',
          strokeWidth: '1.2',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M3 4V7.5H6.5',
          stroke: 'currentColor',
          strokeWidth: '1.2',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    /** 生成中的转圈。 */
    function LoadingSpinner() {
      return h(
        'span',
        { className: 'dsh-pw-spinner' },
        h(
          'svg',
          { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': true },
          h('circle', {
            cx: '8',
            cy: '8',
            r: '6',
            stroke: 'currentColor',
            strokeWidth: '2',
            strokeLinecap: 'round',
            strokeDasharray: '28 10',
          }),
        ),
      )
    }

    /**
     * 算说明框相对 `.dsh-pw-wrap` 的 left/top（px）：贴着菜单左缘放；左边放不下就贴菜单右缘。
     * 用 position:absolute（与菜单同一坐标系），避免被外层 filter/backdrop 当成包含块而错位/看不见；
     * 按菜单 rect 而不是 wrap 计算，避免与向左展开的菜单重叠。
     */
    function popoverPlacement(wrapEl, menuEl) {
      if (!wrapEl || !menuEl) return undefined
      const wrapRect = wrapEl.getBoundingClientRect()
      const menuRect = menuEl.getBoundingClientRect()
      const W = 232
      const GAP = 8
      let left = menuRect.left - wrapRect.left - W - GAP
      if (left < 4) left = menuRect.right - wrapRect.left + GAP
      const top = menuRect.top - wrapRect.top
      return { left: Math.round(left), top: Math.round(top) }
    }

    /** 风格档位说明悬浮框：标题 + 量级标签 + 原理一句 + 量级说明。 */
    function StyleInfoPopover({ styleId, left, top, t }) {
      return h(
        'div',
        {
          id: POPOVER_ID,
          className: 'dsh-pw-popover',
          role: 'tooltip',
          style: { left: `${left}px`, top: `${top}px` },
        },
        h(
          'div',
          { className: 'dsh-pw-popover-head' },
          h('span', { className: 'dsh-pw-popover-title' }, t(`style.${styleId}`)),
          h('span', { className: 'dsh-pw-popover-lv' }, t(`style.lv.${styleId}`)),
        ),
        h('p', { className: 'dsh-pw-popover-desc' }, t(`style.desc.${styleId}`)),
        h('p', { className: 'dsh-pw-popover-mag' }, t(`style.mag.${styleId}`)),
      )
    }

    function pickStyle(value) {
      return typeof value === 'string' && STYLE_ORDER.includes(value) ? value : STYLE_ORDER[0]
    }

    function readStyle() {
      try {
        return pickStyle(window.localStorage.getItem(STYLE_KEY))
      } catch {
        return STYLE_ORDER[0]
      }
    }

    function writeStyle(styleId) {
      try {
        window.localStorage.setItem(STYLE_KEY, styleId)
      } catch {
        /* 隐私模式/配额满：仅丢失偏好，不影响本次选择 */
      }
    }

    function pickMode(value) {
      return typeof value === 'string' && MODE_ORDER.includes(value) ? value : MODE_ORDER[0]
    }

    function readMode() {
      try {
        return pickMode(window.localStorage.getItem(MODE_KEY))
      } catch {
        return MODE_ORDER[0]
      }
    }

    function writeMode(modeId) {
      try {
        window.localStorage.setItem(MODE_KEY, modeId)
      } catch {
        /* 隐私模式/配额满：仅丢失偏好，不影响本次选择 */
      }
    }

    /** 「可编辑预览条」是否开启（默认关；只在点击触发时读一次）。 */
    function readPreviewDock() {
      try {
        return window.localStorage.getItem(PREVIEW_KEY) === '1'
      } catch {
        return false
      }
    }

    function writePreviewDock(on) {
      try {
        window.localStorage.setItem(PREVIEW_KEY, on ? '1' : '0')
      } catch {
        /* 隐私模式/配额满：仅丢失偏好，不影响本次选择 */
      }
    }

    /** sessionStorage：按会话记住预览/编辑态，默认 preview。 */
    function previewModeKey(sessionId) {
      return `dsh-prompt-wit.previewMode.${sessionId ?? ''}`
    }

    function readPreviewMode(sessionId) {
      try {
        return window.sessionStorage.getItem(previewModeKey(sessionId)) === 'edit'
          ? 'edit'
          : 'preview'
      } catch {
        return 'preview'
      }
    }

    function writePreviewMode(sessionId, mode) {
      try {
        window.sessionStorage.setItem(
          previewModeKey(sessionId),
          mode === 'edit' ? 'edit' : 'preview',
        )
      } catch {
        /* 隐私模式/配额满：仅丢失偏好，不影响本次选择 */
      }
    }

    /** 复用平台导出的 MarkdownText（自带 katex/mdast 与样式）；拿不到返回 undefined。只试一次。 */
    let markdownTextReady = false
    let markdownText = undefined
    function getMarkdownText() {
      if (!markdownTextReady) {
        markdownTextReady = true
        try {
          const P = require('@deepseek-ai/dsh-client-ui-primitives')
          markdownText = (P && P.MarkdownText) || undefined
        } catch {
          markdownText = undefined
        }
      }
      return markdownText
    }

    /** 行内：`code` / **粗体** / [文本](url)；其余按纯文本。返回 React 节点数组。 */
    function inlineNodes(text) {
      const s = String(text)
      const out = []
      const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g
      let last = 0
      let n = 0
      let m
      while ((m = re.exec(s)) !== null) {
        if (m.index > last) out.push(s.slice(last, m.index))
        const tok = m[0]
        if (tok[0] === '`') out.push(h('code', { key: `in-${n++}` }, tok.slice(1, -1)))
        else if (tok.startsWith('**')) out.push(h('strong', { key: `in-${n++}` }, tok.slice(2, -2)))
        else {
          const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok)
          out.push(
            h(
              'a',
              { key: `in-${n++}`, href: link[2], target: '_blank', rel: 'noreferrer' },
              link[1],
            ),
          )
        }
        last = m.index + tok.length
      }
      if (last < s.length) out.push(s.slice(last))
      return out
    }

    /** 单行 → 块节点（标题 / 列表项 / 段落）；空行返回 null。 */
    function lineNode(line, key) {
      if (line.trim() === '') return null
      const heading = /^(#{1,3})\s+(.*)$/.exec(line)
      if (heading) return h('div', { key, className: 'dsh-pw-md-h' }, inlineNodes(heading[2]))
      if (/^\s*[-*]\s+/.test(line)) {
        return h(
          'div',
          { key, className: 'dsh-pw-md-li' },
          '• ',
          inlineNodes(line.replace(/^\s*[-*]\s+/, '')),
        )
      }
      if (/^\s*\d+\.\s+/.test(line))
        return h('div', { key, className: 'dsh-pw-md-li' }, inlineNodes(line))
      return h('p', { key, className: 'dsh-pw-md-p' }, inlineNodes(line))
    }

    /** 轻量 Markdown 兜底（纯 React 元素，不用 dangerouslySetInnerHTML）。 */
    function renderMarkdownLite(text) {
      const parts = String(text).split(/(```[\s\S]*?```)/g)
      const nodes = []
      let n = 0
      for (const part of parts) {
        if (/^```/.test(part)) {
          const body = part.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '')
          nodes.push(
            h('pre', { key: `blk-${n++}`, className: 'dsh-pw-md-pre' }, h('code', null, body)),
          )
        } else {
          for (const line of part.split('\n')) {
            const node = lineNode(line, `blk-${n++}`)
            if (node !== null) nodes.push(node)
          }
        }
      }
      return nodes
    }

    /** 量主输入框卡片宽度与左偏，返回要加到预览卡上的内联样式；取不到返回 undefined。 */
    function measurePreviewBox(el) {
      if (el === null) return undefined
      const card = document.querySelector('[data-composer-card]')
      if (card === null) return undefined
      const dock = el.parentElement ?? el
      const cardRect = card.getBoundingClientRect()
      const dockRect = dock.getBoundingClientRect()
      return {
        width: `${Math.round(cardRect.width)}px`,
        marginLeft: `${Math.round(cardRect.left - dockRect.left)}px`,
      }
    }

    /** 监听窗口 resize 与卡片尺寸变化；返回清理函数。ResizeObserver 不存在时只靠 resize。 */
    function observePreviewBox(onChange) {
      window.addEventListener('resize', onChange)
      const card = document.querySelector('[data-composer-card]')
      let observer
      if (card !== null && typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(onChange)
        observer.observe(card)
      }
      return () => {
        window.removeEventListener('resize', onChange)
        if (observer !== undefined) observer.disconnect()
      }
    }

    /** 补全结果的可编辑预览条：采用前不动原草稿；宽度对齐主输入框卡片。 */
    function PreviewDock(props) {
      const { sessionId, inputActions, t } = props
      const initial = previewBus.value
      const [value, setValue] = useState(initial)
      const [text, setText] = useState(initial !== null ? initial.text : '')
      const [mode, setMode] = useState(() => readPreviewMode(sessionId))
      const [box, setBox] = useState(undefined)
      const previewRef = useRef(null)

      // 订阅发布总线；返回的 unsubscribe 在卸载时清理，避免泄漏。
      useEffect(
        () =>
          previewBus.subscribe(() => {
            const next = previewBus.value
            setValue(next)
            if (next !== null) setText(next.text)
          }),
        [],
      )

      // 会话切换时按该会话记住的态恢复（默认 preview）。
      useEffect(() => {
        setMode(readPreviewMode(sessionId))
      }, [sessionId])

      // 打开预览时测量卡片宽度，并跟随窗口 resize / 卡片尺寸变化；卸载清理监听。
      useEffect(() => {
        if (value === null) return undefined
        const el = previewRef.current
        if (el === null) return undefined
        const update = () => setBox(measurePreviewBox(el))
        update()
        return observePreviewBox(update)
      }, [value])

      if (value === null || value.sessionId !== sessionId) return null

      const chooseMode = (next) => {
        setMode(next)
        writePreviewMode(sessionId, next)
      }
      const adoptSend = () => {
        previewBus.set(null)
        inputActions?.setDraft(text)
        inputActions?.submit?.()
      }
      const adoptOnly = () => {
        previewBus.set(null)
        inputActions?.setDraft(text)
      }
      const cancel = () => previewBus.set(null)
      const Markdown = getMarkdownText()

      return h(
        'div',
        { className: 'dsh-pw-preview', ref: previewRef, style: box, 'data-dsh-pw-preview': '' },
        h(
          'div',
          { className: 'dsh-pw-preview-head' },
          h('div', { className: 'dsh-pw-preview-title' }, t('previewTitle')),
          h(
            'div',
            { className: 'dsh-pw-preview-tabs' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-pw-tab',
                'aria-pressed': mode === 'preview',
                onClick: () => chooseMode('preview'),
              },
              t('previewTabPreview'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-pw-tab',
                'aria-pressed': mode === 'edit',
                onClick: () => chooseMode('edit'),
              },
              t('previewTabEdit'),
            ),
          ),
        ),
        mode === 'edit'
          ? h('textarea', {
              className: 'dsh-pw-preview-text',
              value: text,
              onChange: (event) => setText(event.target.value),
            })
          : h(
              'div',
              { className: 'dsh-pw-preview-md' },
              Markdown
                ? h(Markdown, {
                    text,
                    variant: 'compact',
                    omitHtml: true,
                    labels: {
                      code: { copyLabel: '复制', copiedLabel: '已复制' },
                      footnotes: '脚注',
                    },
                  })
                : renderMarkdownLite(text),
            ),
        h(
          'div',
          { className: 'dsh-pw-preview-actions' },
          h(
            'button',
            { type: 'button', className: 'dsh-pw-btn dsh-pw-btn-primary', onClick: adoptSend },
            t('adoptSend'),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-pw-btn', onClick: adoptOnly },
            t('adoptOnly'),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-pw-btn', onClick: cancel },
            t('cancelPreview'),
          ),
        ),
      )
    }

    /** 设置页：一个开关控制「可编辑预览条」。切换即写 localStorage。 */
    function PromptWitSettings(props) {
      const { t } = props
      const [on, setOn] = useState(readPreviewDock)
      const toggle = (event) => {
        const next = event.target.checked
        setOn(next)
        writePreviewDock(next)
      }
      return h(
        'div',
        { className: 'dsh-pw-settings' },
        h('h3', { className: 'dsh-pw-settings-title' }, t('settingsTitle')),
        h(
          'label',
          null,
          h('input', { type: 'checkbox', checked: on, onChange: toggle }),
          h('span', null, t('previewToggle')),
        ),
        h('div', { className: 'dsh-pw-settings-hint' }, t('previewHint')),
      )
    }

    function PolishButton(props) {
      const { sessionId, useInput, inputActions, t } = props
      const draft = useInput((state) => state.draft)
      const phase = useInput((state) => state.phase)

      const [status, setStatus] = useState('idle')
      const [errorMessage, setErrorMessage] = useState(undefined)
      const [backup, setBackup] = useState(undefined)
      const [styleId, setStyleId] = useState(readStyle)
      const [modeId, setModeId] = useState(readMode)
      const [menuOpen, setMenuOpen] = useState(false)
      const [hoveredStyle, setHoveredStyle] = useState(undefined)
      const [popover, setPopover] = useState(undefined)
      const controllerRef = useRef(undefined)
      const wrapRef = useRef(null)
      const menuRef = useRef(null)
      /** 写入改写结果到观察到草稿变化之间的标记。 */
      const awaitingApplyRef = useRef(false)

      const setDraft = inputActions?.setDraft
      const text = typeof draft === 'string' ? draft : ''
      const hasContent = text.trim().length > 0
      const busy = phase === 'adjudicating' || phase === 'submitting'
      const currentRef = useRef({ text, sessionId, busy })
      currentRef.current = { text, sessionId, busy }

      // 草稿编辑 / 提交 / 切换会话都会作废在途润色。
      useEffect(() => {
        if (controllerRef.current === undefined) return
        controllerRef.current.abort()
        controllerRef.current = undefined
        setStatus('idle')
      }, [text, sessionId, busy])

      useEffect(() => {
        awaitingApplyRef.current = false
        setBackup(undefined)
        setStatus('idle')
        setErrorMessage(undefined)
      }, [sessionId])

      // 用户已越过模型版本（继续编辑）后，回退备份失效。
      useEffect(() => {
        if (backup === undefined) return
        const same = text === backup.after
        if (awaitingApplyRef.current) {
          if (same) awaitingApplyRef.current = false
          return
        }
        if (same) return
        setBackup(undefined)
        setStatus((current) => (current === 'revert' ? 'idle' : current))
      }, [text, backup])

      useEffect(
        () => () => {
          controllerRef.current?.abort()
          controllerRef.current = undefined
        },
        [],
      )

      // 菜单：外部点击 / Esc / 失焦 / 滚动关闭。
      useEffect(() => {
        if (!menuOpen) return undefined
        const onPointerDown = (event) => {
          if (wrapRef.current !== null && wrapRef.current.contains(event.target)) return
          setMenuOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setMenuOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        const onBlur = () => setMenuOpen(false)
        window.addEventListener('blur', onBlur)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
          window.removeEventListener('blur', onBlur)
        }
      }, [menuOpen])

      // 菜单关闭或进入 loading 时，清掉悬停档位，说明框随之消失。
      useEffect(() => {
        if (!menuOpen || status === 'loading') setHoveredStyle(undefined)
      }, [menuOpen, status])

      // 悬停/聚焦某档位时，量一次菜单位置，决定说明框放左还是放右。
      useEffect(() => {
        if (!menuOpen || hoveredStyle === undefined || status === 'loading') {
          setPopover(undefined)
          return
        }
        setPopover(popoverPlacement(wrapRef.current, menuRef.current))
      }, [menuOpen, hoveredStyle, status])

      const chooseStyle = useCallback((nextStyle) => {
        setStyleId(nextStyle)
        writeStyle(nextStyle)
        setMenuOpen(false)
      }, [])

      const chooseMode = useCallback((nextMode) => {
        setModeId(nextMode)
        writeMode(nextMode)
        setMenuOpen(false)
      }, [])

      const trigger = useCallback(async () => {
        if (typeof setDraft !== 'function') return
        const original = text
        if (original.trim() === '') return
        controllerRef.current?.abort()
        const controller = new AbortController()
        controllerRef.current = controller
        setErrorMessage(undefined)
        setStatus('loading')
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              text: original,
              style: styleId,
              mode: modeId,
              ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
            }),
            signal: controller.signal,
          })
          const payload = await response.json().catch(() => undefined)
          if (controllerRef.current !== controller || controller.signal.aborted) return
          controllerRef.current = undefined
          const current = currentRef.current
          if (current.text !== original || current.sessionId !== sessionId || current.busy) {
            setStatus('idle')
            return
          }
          // 草稿已足够清晰、模型原样返回：不换成改写/回退态，草稿不动。
          if (payload?.ok === true && payload.noChange === true) {
            setStatus('idle')
            return
          }
          if (
            response.ok &&
            payload?.ok === true &&
            typeof payload.text === 'string' &&
            payload.text.trim() !== ''
          ) {
            // 功能 A 开启：不直接回填，交给可编辑预览条（原草稿不动）。
            if (readPreviewDock()) {
              previewBus.set({ sessionId, original, text: payload.text })
              setStatus('idle')
              return
            }
            awaitingApplyRef.current = true
            setDraft(payload.text)
            setBackup({ before: original, after: payload.text })
            setStatus('revert')
            return
          }
          setStatus('error')
          setErrorMessage(typeof payload?.error === 'string' ? payload.error : t('failed'))
        } catch (error) {
          if (controllerRef.current !== controller) return
          controllerRef.current = undefined
          if (error?.name === 'AbortError') {
            setStatus('idle')
            return
          }
          setStatus('error')
          setErrorMessage(error instanceof Error ? error.message : String(error))
        }
      }, [setDraft, text, sessionId, styleId, modeId, t])

      const cancel = useCallback(() => {
        controllerRef.current?.abort()
        controllerRef.current = undefined
        setStatus('idle')
        setErrorMessage(undefined)
      }, [])

      const revert = useCallback(() => {
        if (typeof setDraft !== 'function' || backup === undefined) return
        awaitingApplyRef.current = false
        setDraft(backup.before)
        setBackup(undefined)
        setStatus('idle')
        setErrorMessage(undefined)
      }, [setDraft, backup])

      if (typeof setDraft !== 'function') return null
      const loading = status === 'loading'
      const reverting = status === 'revert' && backup !== undefined

      const styleLabel = t(`style.${styleId}`)
      const label =
        errorMessage ??
        (loading
          ? t('polishing')
          : reverting
            ? t('revert')
            : !hasContent
              ? t('empty')
              : `${t('tooltip')} · ${styleLabel} · ${t(`mode.${modeId}`)}`)
      const disabled = loading ? false : busy || !hasContent
      const onClick = loading ? cancel : reverting ? revert : trigger

      // 当前该显示哪一档的说明框（三个条件都满足才显示）。
      const infoStyle =
        menuOpen && !loading && hoveredStyle !== undefined && popover !== undefined
          ? hoveredStyle
          : undefined

      const menu =
        menuOpen && !loading
          ? h(
              'div',
              {
                className: 'dsh-pw-menu',
                role: 'menu',
                'aria-label': t('styleMenu'),
                ref: menuRef,
              },
              h('div', { className: 'dsh-pw-menu-title' }, t('styleMenu')),
              ...STYLE_ORDER.map((id) =>
                h(
                  'button',
                  {
                    key: id,
                    type: 'button',
                    className: 'dsh-pw-item',
                    role: 'menuitemradio',
                    'aria-checked': id === styleId,
                    'aria-describedby': infoStyle === id ? POPOVER_ID : undefined,
                    'data-style': id,
                    onClick: () => chooseStyle(id),
                    onMouseEnter: () => setHoveredStyle(id),
                    onFocus: () => setHoveredStyle(id),
                    onMouseLeave: () =>
                      setHoveredStyle((current) => (current === id ? undefined : current)),
                    onBlur: () =>
                      setHoveredStyle((current) => (current === id ? undefined : current)),
                  },
                  h('span', { className: 'dsh-pw-check' }, id === styleId ? '✓' : ''),
                  h('span', null, t(`style.${id}`)),
                ),
              ),
              h('div', { className: 'dsh-pw-menu-title' }, t('modeMenu')),
              ...MODE_ORDER.map((id) =>
                h(
                  'button',
                  {
                    key: id,
                    type: 'button',
                    className: 'dsh-pw-item',
                    role: 'menuitemradio',
                    'aria-checked': id === modeId,
                    'data-mode': id,
                    onClick: () => chooseMode(id),
                  },
                  h('span', { className: 'dsh-pw-check' }, id === modeId ? '✓' : ''),
                  h('span', null, t(`mode.${id}`)),
                ),
              ),
            )
          : null

      return h(
        React.Fragment,
        null,
        h('style', { 'data-plugin': '@local/dsh-prompt-wit' }, CSS),
        h(
          'span',
          { className: 'dsh-pw-wrap', ref: wrapRef },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-pw-button',
              'data-state': loading ? 'loading' : reverting ? 'revert' : 'idle',
              'data-style': styleId,
              'data-dsh-prompt-wit': '',
              onClick,
              onContextMenu: (event) => {
                event.preventDefault()
                // 有内容才弹菜单；空内容（按钮置灰）时右键什么都不出。
                if (loading || !hasContent) return
                setMenuOpen((open) => !open)
              },
              onKeyDown: (event) => {
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault()
                  if (!loading && hasContent) setMenuOpen((open) => !open)
                }
              },
              disabled,
              title: label,
              'aria-label': label,
              'aria-haspopup': 'menu',
              'aria-expanded': menuOpen,
            },
            loading ? h(LoadingSpinner) : reverting ? h(RevertIcon) : h(SparkIcon),
          ),
          menu,
          infoStyle !== undefined
            ? h(StyleInfoPopover, {
                styleId: infoStyle,
                left: popover.left,
                top: popover.top,
                t,
              })
            : null,
        ),
      )
    }

    return {
      name: 'prompt-wit-client',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () =>
            ctx.locale.register(NS, {
              zh: {
                tooltip: '妙思 · 润色提示词',
                empty: '先写点内容，再点「妙思」',
                polishing: '妙思润色中…',
                revert: '恢复原文',
                failed: '润色失败',
                styleMenu: '润色风格（右键切换）',
                'style.balanced': '平衡',
                'style.concise': '精简',
                'style.detailed': '详细',
                'style.code': '代码',
                'style.lv.balanced': '中',
                'style.desc.balanced':
                  '补齐目标、范围、约束、期望输出；完整但不注水，适合大多数日常需求。',
                'style.mag.balanced': '量级：一句草稿会扩成多段，偏长。',
                'style.lv.concise': '短',
                'style.desc.concise': '在保证不被误解的前提下尽量短，能省则省。',
                'style.mag.concise': '四档里最短，但当前仍会明显扩写。',
                'style.lv.detailed': '长',
                'style.desc.detailed': '显式分节：任务 / 上下文 / 约束 / 输出格式，结构最完整。',
                'style.mag.detailed': '最长，条目最多。',
                'style.lv.code': '偏长',
                'style.desc.code': '面向编码助手：补语言/运行时、输入输出、边界情况、验证方式。',
                'style.mag.code': '偏长，带结构化代码要求。',
                modeMenu: '补全方式',
                'mode.two-step': '两步（更准）',
                'mode.one-step': '一步（更快）',
                settingsTitle: '妙思',
                previewTitle: '妙思补全预览 · 可编辑',
                adoptSend: '采用并发送',
                adoptOnly: '仅替换草稿',
                cancelPreview: '取消',
                previewToggle: '补全后显示可编辑预览条（A · 实验）',
                previewHint: '关闭时为默认：结果直接回填输入框',
                previewTabPreview: '预览',
                previewTabEdit: '编辑',
              },
              en: {
                tooltip: 'Prompt Wit · polish',
                empty: 'Write something first',
                polishing: 'Polishing…',
                revert: 'Revert',
                failed: 'Polish failed',
                styleMenu: 'Polish style (right-click to change)',
                'style.balanced': 'Balanced',
                'style.concise': 'Concise',
                'style.detailed': 'Detailed',
                'style.code': 'Code',
                'style.lv.balanced': 'Medium',
                'style.desc.balanced':
                  'Complete but not padded: task, scope, constraints, expected output. Good default.',
                'style.mag.balanced': 'Length: a short draft becomes several sections.',
                'style.lv.concise': 'Short',
                'style.desc.concise': 'As terse as possible without ambiguity.',
                'style.mag.concise': 'Shortest of the four, but still expands noticeably.',
                'style.lv.detailed': 'Long',
                'style.desc.detailed':
                  'Explicit sections: task, context, constraints, output format.',
                'style.mag.detailed': 'Longest, most items.',
                'style.lv.code': 'Full',
                'style.desc.code':
                  'For coding: language, inputs/outputs, edge cases, verification.',
                'style.mag.code': 'Long, with structured code requirements.',
                modeMenu: 'Completion mode',
                'mode.two-step': 'Two-step (better)',
                'mode.one-step': 'One-step (faster)',
                settingsTitle: 'Prompt Wit',
                previewTitle: 'Prompt Wit preview · editable',
                adoptSend: 'Adopt & send',
                adoptOnly: 'Replace draft only',
                cancelPreview: 'Cancel',
                previewToggle: 'Show an editable preview bar after completion (A · experimental)',
                previewHint:
                  'Off is the default: the result is written straight into the composer.',
                previewTabPreview: 'Preview',
                previewTabEdit: 'Edit',
              },
            }),
          'prompt-wit: dictionaries',
        )
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('conversation.input.right', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.right',
              id: 'prompt-wit',
              order: 20,
              inject: () => ({ t }),
            },
            PolishButton,
          ),
        )
        // 功能 A：补全结果的可编辑预览条（默认关；开关在设置里）。
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'prompt-wit-preview',
              order: 30,
              inject: () => ({ t }),
            },
            PreviewDock,
          ),
        )
        // 设置页：一个开关控制预览条。
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'prompt-wit',
              order: 60,
              label: t('settingsTitle'),
              inject: () => ({ t }),
            },
            PromptWitSettings,
          ),
        )
      },
    }
  },
})
