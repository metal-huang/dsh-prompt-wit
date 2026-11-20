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
  position: fixed; z-index: 1200; width: 232px; padding: 8px 10px;
  border: 0; border-radius: var(--dsw-radius-lg, 16px);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-overlay));
  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));
  color: var(--dsw-alias-label-secondary);
  font-size: 12px; line-height: 16px; pointer-events: none;
  box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
}
.dsh-pw-popover-head { display: flex; align-items: baseline; gap: 6px; margin-bottom: 4px; }
.dsh-pw-popover-title { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dsh-pw-popover-lv {
  margin-left: auto; padding: 0 6px; border-radius: 999px; font-size: 11px; line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-interactive-bg-hover));
}
.dsh-pw-popover-desc { margin: 0 0 4px; }
.dsh-pw-popover-mag { margin: 0; color: var(--dsw-alias-label-tertiary); }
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
     * 量菜单在视口里的位置，算说明框的 fixed 坐标（left/top，px）。
     * 用 position:fixed 渲染，避免被输入框祖先的 overflow 裁掉；默认放菜单左侧，
     * 左侧放不下就翻到右侧，最后夹回视口内，避免贴边被截断。
     */
    function popoverPlacement(wrapEl, menuEl) {
      if (!wrapEl || !menuEl) return undefined
      const menu = menuEl.getBoundingClientRect()
      const W = 232
      const GAP = 8
      const MARGIN = 8
      const EST_H = 120
      const vw = window.innerWidth
      const vh = window.innerHeight
      let left = menu.left - W - GAP
      if (left < MARGIN) left = menu.right + GAP
      if (left + W > vw - MARGIN) left = vw - MARGIN - W
      if (left < MARGIN) left = MARGIN
      let top = menu.top
      if (top + EST_H > vh - MARGIN) top = vh - MARGIN - EST_H
      if (top < MARGIN) top = MARGIN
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
      },
    }
  },
})
