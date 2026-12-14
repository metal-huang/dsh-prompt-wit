/**
 * 妙思 Prompt Wit — Client half.
 *
 * 在输入框右侧（提交按钮前）渲染一个「妙思」按钮，驱动一次 Host 润色调用。
 *
 * - 左键：润色当前草稿；右键（或 Shift+F10）：切换风格（平衡 / 精简 / 详细 / 代码），
 *   选择持久化在 localStorage，默认「平衡」。
 * - 草稿为空且无改写结果时不显示；生成中显示转圈，悬浮提示「点击取消」、再点弹确认框才真正取消；
 * - 成功后按钮变回退箭头，原文本一键可回；编辑过改写文本则备份失效；
 * - 失败不改动草稿，原因写在 tooltip。
 *
 * 模型不在这里选：Host 直接读会话自身的 durable modelSelection / requestHeader，
 * 所以旁路调用用的就是这段会话本来在用的模型与完整上下文前缀（从而命中缓存）。
 */

window.__ModuleLoader__.load({
  id: '@metal-huang/dsh-prompt-wit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'promptWit'
    const ROUTE = '/api/dsh-prompt-wit/polish'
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
     * 按会话保存补全态。结果的生命周期不能再绑在按钮组件上——组件会随切换会话卸载，
     * 结果就会凭空消失（这正是要修的 bug）。entry.status ∈ pending/done/error，
     * controller 不入 entry（也绝不进持久化），只活在 RUNS 里供用户显式取消。
     */
    const POLISH_KEY_PREFIX = 'dsh-prompt-wit.polishResult.'
    /** 在途请求的中止句柄，按会话隔离；只有用户点「取消」才会 abort。 */
    const RUNS = new Map()
    /**
     * 当前挂载的按钮实例，按会话登记。请求完成时据此判断「该会话是不是正开着」：
     * 决定贴回草稿，还是把结果留在 store 等用户切回来。
     */
    const LIVE_MOUNTS = new Map()

    function storeKey(sessionId) {
      return typeof sessionId === 'string' ? sessionId : ''
    }

    /** 把已完成/失败结果写进 sessionStorage：整页刷新后据此恢复标记与预览。 */
    function persistEntry(key, entry) {
      try {
        window.sessionStorage.setItem(
          POLISH_KEY_PREFIX + key,
          JSON.stringify({
            status: entry.status,
            original: entry.original,
            result: entry.result,
            style: entry.style,
            mode: entry.mode,
            error: entry.error ?? null,
            finishedAt: entry.finishedAt,
          }),
        )
      } catch {
        /* 隐私模式/配额满：只丢持久化，内存态仍可用 */
      }
    }

    function clearPersisted(key) {
      try {
        window.sessionStorage.removeItem(POLISH_KEY_PREFIX + key)
      } catch {
        /* 忽略 */
      }
    }

    const polishStore = {
      entries: new Map(),
      subs: new Set(),
      get(sessionId) {
        return this.entries.get(storeKey(sessionId))
      },
      set(sessionId, entry) {
        const key = storeKey(sessionId)
        this.entries.set(key, entry)
        // pending 不落盘：刷新本就丢在途，只保已完成/失败结果。
        if (entry.status === 'done' || entry.status === 'error') persistEntry(key, entry)
        else clearPersisted(key)
        this.notify()
      },
      /** 消费即清：采用/取消后删条目与持久化，刷新不再出现。 */
      consume(sessionId) {
        const key = storeKey(sessionId)
        const had = this.entries.delete(key)
        clearPersisted(key)
        if (had) this.notify()
      },
      notify() {
        this.subs.forEach((f) => f())
      },
      subscribe(f) {
        this.subs.add(f)
        return () => this.subs.delete(f)
      },
    }

    /** 把一条 sessionStorage 原始串还原成 store entry；非法/非终态返回 undefined。 */
    function parsePersistedEntry(raw) {
      let parsed
      try {
        parsed = JSON.parse(raw ?? 'null')
      } catch {
        return undefined
      }
      if (!parsed || (parsed.status !== 'done' && parsed.status !== 'error')) return undefined
      return {
        status: parsed.status,
        original: typeof parsed.original === 'string' ? parsed.original : '',
        result: typeof parsed.result === 'string' ? parsed.result : '',
        style: parsed.style,
        mode: parsed.mode,
        error: typeof parsed.error === 'string' ? parsed.error : undefined,
        startedAt: 0,
        finishedAt: Number(parsed.finishedAt) || 0,
      }
    }

    /** factory 内一次性水合：把 sessionStorage 里 done/error 记录恢复进 store。 */
    function hydratePolishStore() {
      try {
        const storage = window.sessionStorage
        const keys = []
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i)
          if (typeof key === 'string' && key.startsWith(POLISH_KEY_PREFIX)) keys.push(key)
        }
        for (const key of keys) {
          const entry = parsePersistedEntry(storage.getItem(key))
          if (entry !== undefined)
            polishStore.entries.set(key.slice(POLISH_KEY_PREFIX.length), entry)
        }
      } catch {
        /* 水合失败就按空 store 处理 */
      }
    }

    /** 订阅某会话的补全态；sessionId 变化时重读，后台完成能实时刷新。 */
    function usePolishEntry(sessionId) {
      const [entry, setEntry] = useState(() => polishStore.get(sessionId))
      useEffect(() => {
        const read = () => setEntry(polishStore.get(sessionId))
        read()
        return polishStore.subscribe(read)
      }, [sessionId])
      return entry
    }

    /** 记一次失败态（持久化，切回/刷新都能看到并重试）。 */
    function setPolishError(sessionId, { original, style, mode, error, startedAt }) {
      polishStore.set(sessionId, {
        status: 'error',
        original,
        result: '',
        style,
        mode,
        error,
        startedAt,
        finishedAt: Date.now(),
      })
    }

    /** 真正发请求并解析 JSON：优先自定义 transport.fetch，否则一律同源 /api（Web 与桌面协议代理通用）。 */
    async function postPolish({ sessionId, text, style, mode, signal }) {
      const body = { text, style, mode }
      if (typeof sessionId === 'string' && sessionId !== '') body.sessionId = sessionId
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      }
      const transport = globalThis.__DSH_TRANSPORT__
      // 桌面端（dsh-app://app）的认证 Cookie 由主进程私有保管，同源 /api 请求会经 forwardWebRequest
      // 注入凭据转发到本机服务；切勿直接请求 streamBaseUrl（会绕过认证代理并撞跨域围栏）。
      const response =
        typeof transport?.fetch === 'function'
          ? await transport.fetch(ROUTE, init)
          : await fetch(ROUTE, init)
      const payload = await response.json().catch(() => undefined)
      return { response, payload }
    }

    /**
     * 发起一次补全，把生命周期交给 polishStore：组件卸载/切会话都不中止，
     * 只有用户显式取消才 abort。完成时再决定「即时回填」还是「留在 store」。
     */
    async function polishRequest({ sessionId, text, style, mode, t }) {
      const key = storeKey(sessionId)
      RUNS.get(key)?.abort()
      const controller = new AbortController()
      RUNS.set(key, controller)
      const startedAt = Date.now()
      polishStore.set(sessionId, {
        status: 'pending',
        original: text,
        result: '',
        style,
        mode,
        error: undefined,
        startedAt,
        finishedAt: 0,
      })
      let result
      try {
        result = await postPolish({ sessionId, text, style, mode, signal: controller.signal })
      } catch (error) {
        // 已被更新的请求或取消抢先接管：这一次的异常无需再改状态。
        if (RUNS.get(key) !== controller) return
        RUNS.delete(key)
        if (error?.name === 'AbortError' || controller.signal.aborted) {
          polishStore.consume(sessionId)
          return
        }
        setPolishError(sessionId, {
          original: text,
          style,
          mode,
          error: error instanceof Error ? error.message : String(error),
          startedAt,
        })
        return
      }
      if (RUNS.get(key) !== controller) return
      RUNS.delete(key)
      settlePolish({ sessionId, text, style, mode, startedAt, ...result, t })
    }

    /** 响应是否可作为「补全成功」采用（非空文本 + ok）。 */
    function isPolishSuccess(response, payload) {
      return (
        response.ok &&
        payload?.ok === true &&
        typeof payload.text === 'string' &&
        payload.text.trim() !== ''
      )
    }

    /** 该会话此刻是否应即时回填草稿：正开着 + 草稿没变 + 功能A关闭。 */
    function shouldApplyNow(mount, text) {
      return mount !== undefined && mount.getDraft() === text && !readPreviewDock()
    }

    /** 记一次成功态（持久化，切回/刷新都能看到标记与预览）。 */
    function setPolishDone(sessionId, { original, result, style, mode, startedAt }) {
      polishStore.set(sessionId, {
        status: 'done',
        original,
        result,
        style,
        mode,
        error: undefined,
        startedAt,
        finishedAt: Date.now(),
      })
    }

    /** 已知服务端错误码：优先按客户端语言查 err.<code> 字典，避免英文界面透出后端中文文案。 */
    const KNOWN_ERROR_CODES = new Set([
      'no_model',
      'busy',
      'rate_limited',
      'aborted',
      'fidelity_failed',
      'not_completed',
      'tool_calls',
      'tool_call_leak',
      'empty_result',
      'empty_input',
      'too_long',
      'draft_too_vague',
      'invalid_request',
      'internal',
    ])

    function polishErrorMessage(payload, t) {
      const code = typeof payload?.code === 'string' ? payload.code : ''
      if (KNOWN_ERROR_CODES.has(code)) {
        const key = `err.${code}`
        const localized = t(key)
        if (typeof localized === 'string' && localized !== '' && localized !== key) return localized
      }
      return (typeof payload?.error === 'string' && payload.error) || t('failed')
    }

    /** 完成一次成功/失败：会话正开着就贴回草稿，否则留在 store 等用户回来。 */
    function settlePolish({ sessionId, text, style, mode, startedAt, response, payload, t }) {
      const mount = LIVE_MOUNTS.get(storeKey(sessionId))
      // 草稿已足够清晰、模型原样返回：不换成改写/回退态，给出短暂轻提示避免静默无反馈。
      if (payload?.ok === true && payload.noChange === true) {
        polishStore.consume(sessionId)
        mount?.showNoChange?.()
        return
      }
      if (!isPolishSuccess(response, payload)) {
        setPolishError(sessionId, {
          original: text,
          style,
          mode,
          error: polishErrorMessage(payload, t),
          startedAt,
        })
        return
      }
      // 只有「该会话正开着 + 草稿没被改动 + 预览条关闭」才照旧即时回填；
      // 其余（已切走 / 改了草稿 / 预览条开启）一律留在 store，由预览条呈现。
      if (shouldApplyNow(mount, text)) {
        polishStore.consume(sessionId)
        mount.applyResult(payload.text, text)
        return
      }
      setPolishDone(sessionId, { original: text, result: payload.text, style, mode, startedAt })
    }

    /** 用户显式取消：abort 在途请求并清掉该会话条目；切会话绝不会走到这里。 */
    function cancelPolish(sessionId) {
      const key = storeKey(sessionId)
      const controller = RUNS.get(key)
      if (controller !== undefined) {
        RUNS.delete(key)
        controller.abort()
      }
      polishStore.consume(sessionId)
    }

    hydratePolishStore()

    const CSS = `
.dsh-pw-wrap { position: relative; display: inline-flex; align-items: center; }
.dsh-pw-button {
  display: flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; padding: 0; border: none; border-radius: 50%;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}
.dsh-pw-button:hover:not(:disabled):not([aria-disabled="true"]) { background-color: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }
.dsh-pw-button:active:not(:disabled):not([aria-disabled="true"]) { opacity: 0.8; }
.dsh-pw-button:disabled, .dsh-pw-button[aria-disabled="true"] { opacity: 0.7; cursor: not-allowed; color: var(--dsw-alias-label-tertiary); }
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
  /* 挂在输入卡片的 input.overlay 锚点上：left/right:0 = 卡片宽；bottom:100%+8px 紧贴卡片上沿。
     不要再用 JS 量宽度——"漂在对话里、宽度对不上"正是旧做法(量 [data-composer-card] 再做 marginLeft)造成的。 */
  position: absolute; left: 0; right: 0; bottom: calc(100% + 8px); z-index: 30;
  display: flex; flex-direction: column; gap: 6px; width: auto; box-sizing: border-box;
  padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  box-shadow: var(--dsw-elevation-soft, 0 6px 18px rgba(0, 0, 0, 0.12));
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
.dsh-pw-general-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; }
.dsh-pw-general-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dsh-pw-general-label { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-pw-general-hint { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dsh-pw-switch {
  position: relative; flex: none; width: 36px; height: 20px; padding: 2px; border: 0; border-radius: 999px;
  background: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.35)); cursor: pointer;
  transition: background-color 0.15s ease;
}
.dsh-pw-switch[aria-checked="true"] { background: var(--dsw-alias-label-primary, #111); }
.dsh-pw-switch-knob {
  display: block; width: 16px; height: 16px; border-radius: 50%;
  background: var(--dsw-alias-bg-layer-1, #fff);
  transition: transform 0.15s ease;
}
.dsh-pw-switch[aria-checked="true"] .dsh-pw-switch-knob { transform: translateX(16px); }
.dsh-pw-switch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-pw-menu-sep { height: 1px; margin: 4px 6px; background: var(--dsw-alias-border-l1); }
.dsh-pw-cancel-hint {
  position: absolute; right: 0; bottom: calc(100% + 6px); z-index: 1200;
  padding: 2px 8px; border-radius: 999px; white-space: nowrap;
  background: var(--dsw-alias-bg-overlay, #1f1f1f); color: var(--dsw-alias-label-primary);
  font-size: 11px; line-height: 16px; pointer-events: none;
  box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
}
.dsh-pw-confirm {
  position: absolute; right: 0; bottom: calc(100% + 8px); z-index: 1300;
  display: flex; flex-direction: column; gap: 6px; min-width: 180px; padding: 10px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-overlay)); color: var(--dsw-alias-label-primary);
  box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
}
.dsh-pw-confirm-title { font-size: 13px; line-height: 18px; }
.dsh-pw-confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
.dsh-pw-preview-error { font-size: 13px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-pw-preview-warn { font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.dsh-pw-row-mark {
  display: inline-flex; align-items: center; justify-content: center;
  width: 16px; height: 16px; flex: none; color: var(--dsw-alias-brand-primary);
}
.dsh-pw-row-mark[data-dsh-pw-status="error"] { color: var(--dsw-alias-label-tertiary); }
.dsh-pw-hover { display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.dsh-pw-hover-icon { display: inline-flex; flex: none; color: var(--dsw-alias-brand-primary); }
`

    /** 「妙思」图标：一笔星芒，取「妙/思」的灵光意。size 可调，会话行标记用极小尺寸。 */
    function SparkIcon({ size = 16 } = {}) {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: size, height: size, fill: 'none', 'aria-hidden': true },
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

    /** 「可编辑预览条」偏好订阅表：右键菜单与「通用设置」行实时同步。 */
    const previewDockSubs = new Set()

    /** 「可编辑预览条」是否开启（默认关）。 */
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
      previewDockSubs.forEach((f) => f())
    }

    function usePreviewDockSetting() {
      const [on, setOn] = useState(readPreviewDock)
      useEffect(() => {
        const sync = () => setOn(readPreviewDock())
        previewDockSubs.add(sync)
        return () => previewDockSubs.delete(sync)
      }, [])
      return [on, writePreviewDock]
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
          const href = link[2].trim()
          // 仅放行安全协议（http/https/mailto），拦截 javascript:/data: 等链接。
          if (/^(?:https?:\/\/|mailto:)/i.test(href)) {
            out.push(
              h('a', { key: `in-${n++}`, href, target: '_blank', rel: 'noreferrer' }, link[1]),
            )
          } else {
            out.push(link[1])
          }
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

    /** 失败态预览条：明确错误文案 + 一键重试（用户点才重发，不自动）。 */
    function PreviewErrorBar({ entry, t, onRetry, onCancel }) {
      return h(
        'div',
        { className: 'dsh-pw-preview', 'data-dsh-pw-preview': '', 'data-dsh-pw-status': 'error' },
        h(
          'div',
          { className: 'dsh-pw-preview-head' },
          h('div', { className: 'dsh-pw-preview-title' }, t('previewTitleError')),
        ),
        h('div', { className: 'dsh-pw-preview-error' }, entry.error || t('failed')),
        h(
          'div',
          { className: 'dsh-pw-preview-actions' },
          h(
            'button',
            { type: 'button', className: 'dsh-pw-btn dsh-pw-btn-primary', onClick: onRetry },
            t('retry'),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-pw-btn', onClick: onCancel },
            t('cancelPreview'),
          ),
        ),
      )
    }

    /** 预览条按钮区：草稿被改动时给「覆盖并发送 / 仅替换 / 放弃」，否则常规采用三键。 */
    function PreviewActions({ stale, text, t, onFinish, onConsume }) {
      const buttons = stale
        ? [
            [t('overwriteSend'), 'dsh-pw-btn dsh-pw-btn-primary', true],
            [t('overwriteOnly'), 'dsh-pw-btn', false],
          ]
        : [
            [t('adoptSend'), 'dsh-pw-btn dsh-pw-btn-primary', true],
            [t('adoptOnly'), 'dsh-pw-btn', false],
          ]
      return h(
        'div',
        { className: 'dsh-pw-preview-actions' },
        buttons.map(([label, cls, send]) =>
          h(
            'button',
            { key: label, type: 'button', className: cls, onClick: () => onFinish(text, send) },
            label,
          ),
        ),
        h(
          'button',
          { type: 'button', className: 'dsh-pw-btn', onClick: onConsume },
          stale ? t('discard') : t('cancelPreview'),
        ),
      )
    }

    /** 预览条头部：标题 + 预览/编辑切换。 */
    function PreviewHead({ stale, mode, t, onChooseMode }) {
      return h(
        'div',
        { className: 'dsh-pw-preview-head' },
        h(
          'div',
          { className: 'dsh-pw-preview-title' },
          stale ? t('staleTitle') : t('previewTitle'),
        ),
        h(
          'div',
          { className: 'dsh-pw-preview-tabs' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-pw-tab',
              'aria-pressed': mode === 'preview',
              onClick: () => onChooseMode('preview'),
            },
            t('previewTabPreview'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-pw-tab',
              'aria-pressed': mode === 'edit',
              onClick: () => onChooseMode('edit'),
            },
            t('previewTabEdit'),
          ),
        ),
      )
    }

    /** 预览条正文：编辑态给 textarea，预览态给 Markdown（拿不到组件就用轻量兜底）。 */
    function PreviewBody({ mode, text, onChange, t }) {
      if (mode === 'edit') {
        return h('textarea', {
          className: 'dsh-pw-preview-text',
          value: text,
          onChange: (event) => onChange(event.target.value),
        })
      }
      const Markdown = getMarkdownText()
      return h(
        'div',
        { className: 'dsh-pw-preview-md' },
        Markdown
          ? h(Markdown, {
              text,
              variant: 'compact',
              omitHtml: true,
              labels: {
                code: { copyLabel: t('mdCopy'), copiedLabel: t('mdCopied') },
                footnotes: t('mdFootnotes'),
              },
            })
          : renderMarkdownLite(text),
      )
    }

    /**
     * 补全结果的可编辑预览条：读 polishStore（按会话）。该会话有 done/error 就展开，
     * 即使预览条平时关着——切会话保留的结果也要让用户看到并能采用。采用/取消后消费即清。
     */
    function PreviewDock(props) {
      const { sessionId, useInput, inputActions, t } = props
      const entry = usePolishEntry(sessionId)
      const draft = useInput((state) => state.draft)
      const currentDraft = typeof draft === 'string' ? draft : ''
      const [mode, setMode] = useState(() => readPreviewMode(sessionId))
      const resultText = entry !== undefined && entry.status === 'done' ? entry.result : ''
      const [text, setText] = useState(resultText)

      // 会话切换时按该会话记住的态恢复（默认 preview）。
      useEffect(() => {
        setMode(readPreviewMode(sessionId))
      }, [sessionId])

      // 结果变化（新结果 / 重试完成）时同步编辑框内容。
      useEffect(() => {
        setText(resultText)
      }, [resultText, sessionId])

      // Esc 快捷关闭预览条：若更高层浮层（右键菜单/弹窗/下拉列表）打开或已消费该按键，绝不误删预览结果。
      const active = entry !== undefined && entry.status !== 'pending'
      useEffect(() => {
        if (!active) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          if (
            document.querySelector(
              '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]',
            ) !== null
          ) {
            return
          }
          polishStore.consume(sessionId)
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [active, sessionId])

      // 生成中由按钮转圈承担，预览条不出。
      if (!active) return null

      const chooseMode = (next) => {
        setMode(next)
        writePreviewMode(sessionId, next)
      }
      const onConsume = () => polishStore.consume(sessionId)
      const onFinish = (nextText, send) => {
        onConsume()
        const mount = LIVE_MOUNTS.get(storeKey(sessionId))
        if (!send && mount !== undefined) {
          // 仅替换草稿时同样记下回退备份，与直接回填模式体验一致。
          mount.applyResult(nextText, currentDraft)
          return
        }
        inputActions?.setDraft(nextText)
        if (send) inputActions?.submit?.()
      }

      if (entry.status === 'error') {
        const onRetry = () =>
          polishRequest({
            sessionId,
            text: entry.original,
            style: entry.style,
            mode: entry.mode,
            t,
          })
        return h(PreviewErrorBar, { entry, t, onRetry, onCancel: onConsume })
      }

      // 草稿在补全期间被改动（含被清空/改成纯空白）：都算过期，不静默覆盖。
      // 曾经的 `currentDraft.trim() !== ''` 前置会把「清空草稿」漏判为非过期，
      // 结果照普通采用按钮静默盖掉用户改动——这正是要堵的洞。
      const stale = currentDraft !== entry.original

      return h(
        'div',
        {
          className: 'dsh-pw-preview',
          'data-dsh-pw-preview': '',
          'data-dsh-pw-status': stale ? 'stale' : 'done',
        },
        h(PreviewHead, { stale, mode, t, onChooseMode: chooseMode }),
        stale ? h('div', { className: 'dsh-pw-preview-warn' }, t('staleWarning')) : null,
        h(PreviewBody, { mode, text, onChange: setText, t }),
        h(PreviewActions, { stale, text, t, onFinish, onConsume }),
      )
    }

    /**
     * 会话行左侧的妙思标记：只有该会话有 done/error 结果时才占那一格，否则返回 null 让行保持原样。
     * 该格忙时会被状态圆点占用、标记暂不显示（平台机制，接受）；不抢占点击，点标记=点整行进会话。
     */
    function SessionPolishMark({ sessionId, t }) {
      const entry = usePolishEntry(sessionId)
      if (entry === undefined || (entry.status !== 'done' && entry.status !== 'error')) return null
      const done = entry.status === 'done'
      const label = done ? t('markDone') : t('markError')
      return h(
        'span',
        {
          className: 'dsh-pw-row-mark',
          'data-dsh-pw-mark': '',
          'data-dsh-pw-status': entry.status,
          title: label,
          'aria-label': label,
        },
        h(SparkIcon, { size: 12 }),
      )
    }

    /** 会话行悬浮卡片：讲清「这是什么、点了去哪」；失败态引导点击会话重试。 */
    function SessionPolishHover({ sessionId, t }) {
      const entry = usePolishEntry(sessionId)
      if (entry === undefined || (entry.status !== 'done' && entry.status !== 'error')) return null
      const done = entry.status === 'done'
      return h(
        'div',
        {
          className: 'dsh-pw-hover',
          'data-dsh-pw-hover-mark': '',
          'data-dsh-pw-status': entry.status,
        },
        h(
          'span',
          { className: 'dsh-pw-hover-icon', 'aria-hidden': true },
          h(SparkIcon, { size: 12 }),
        ),
        h('span', null, done ? t('hoverDone') : t('hoverError')),
      )
    }

    /** 通用设置行（挂在「设置 → 通用设置」内，视觉与原生开关行一致，不占用左侧一级设置导航）。 */
    function PromptWitGeneralRow({ t }) {
      const [on, setPreviewDock] = usePreviewDockSetting()
      const rowTitle = `${t('settingsTitle')} · ${t('previewToggle')}`
      return h(
        'div',
        { className: 'dsh-pw-general-row' },
        h(
          'div',
          { className: 'dsh-pw-general-text' },
          h('span', { className: 'dsh-pw-general-label' }, rowTitle),
          h('span', { className: 'dsh-pw-general-hint' }, t('previewHint')),
        ),
        h(
          'button',
          {
            type: 'button',
            role: 'switch',
            'aria-checked': on,
            'aria-label': rowTitle,
            className: 'dsh-pw-switch',
            onClick: () => setPreviewDock(!on),
          },
          h('span', { className: 'dsh-pw-switch-knob', 'aria-hidden': true }),
        ),
      )
    }

    /** 右键风格 / 模式 / 预览条开关菜单（独立组件，保持 PolishButton 体积与复杂度稳定）。 */
    function WitMenu({
      styleId,
      modeId,
      previewOn,
      infoStyle,
      menuRef,
      t,
      onChooseStyle,
      onChooseMode,
      onTogglePreview,
      onHoverStyle,
    }) {
      return h(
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
              onClick: () => onChooseStyle(id),
              onMouseEnter: () => onHoverStyle(id),
              onFocus: () => onHoverStyle(id),
              onMouseLeave: () => onHoverStyle((current) => (current === id ? undefined : current)),
              onBlur: () => onHoverStyle((current) => (current === id ? undefined : current)),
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
              onClick: () => onChooseMode(id),
            },
            h('span', { className: 'dsh-pw-check' }, id === modeId ? '✓' : ''),
            h('span', null, t(`mode.${id}`)),
          ),
        ),
        h('div', { className: 'dsh-pw-menu-sep', role: 'separator' }),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-pw-item',
            role: 'menuitemcheckbox',
            'aria-checked': previewOn,
            'data-preview-toggle': '',
            onClick: () => onTogglePreview(!previewOn),
          },
          h('span', { className: 'dsh-pw-check' }, previewOn ? '✓' : ''),
          h('span', null, t('previewToggle')),
        ),
      )
    }

    function PolishButton(props) {
      const { sessionId, useInput, inputActions, t } = props
      const draft = useInput((state) => state.draft)
      const phase = useInput((state) => state.phase)

      const [backup, setBackup] = useState(undefined)
      const [styleId, setStyleId] = useState(readStyle)
      const [modeId, setModeId] = useState(readMode)
      const [previewOn, setPreviewDock] = usePreviewDockSetting()
      const [noChangeHint, setNoChangeHint] = useState(false)
      const [menuOpen, setMenuOpen] = useState(false)
      const [hoveredStyle, setHoveredStyle] = useState(undefined)
      const [popover, setPopover] = useState(undefined)
      const [hovering, setHovering] = useState(false)
      const [confirmCancel, setConfirmCancel] = useState(false)
      const wrapRef = useRef(null)
      const menuRef = useRef(null)
      const noChangeTimerRef = useRef(null)
      /** 写入改写结果到观察到草稿变化之间的标记。 */
      const awaitingApplyRef = useRef(false)

      const setDraft = inputActions?.setDraft
      const text = typeof draft === 'string' ? draft : ''
      const hasContent = text.trim().length > 0
      const busy = phase === 'adjudicating' || phase === 'submitting'
      const currentRef = useRef({ text })
      currentRef.current = { text }

      // 补全态改由 store 持有（按会话）；按钮只是它的一个观察者。
      const entry = usePolishEntry(sessionId)
      const loading = entry !== undefined && entry.status === 'pending'
      const errored = entry !== undefined && entry.status === 'error'

      // 切会话时清掉上一会话的局部回退备份与短暂提示，避免串状态。
      useEffect(() => {
        awaitingApplyRef.current = false
        setBackup(undefined)
        setNoChangeHint(false)
      }, [sessionId])

      // 把本按钮登记为该会话的「活挂载点」：完成时据此判断能否就地回填草稿。
      // 切会话会卸载本实例并注销登记，但**绝不 abort** 在途请求——结果交给 store，
      // 这也正是「切走再回来结果还在」的关键（旧代码在此 abort，结果就丢了）。
      useEffect(() => {
        const key = storeKey(sessionId)
        const mount = {
          getDraft: () => currentRef.current.text,
          applyResult: (resultText, original) => {
            awaitingApplyRef.current = true
            setDraft?.(resultText)
            setBackup({ before: original, after: resultText })
          },
          showNoChange: () => {
            if (noChangeTimerRef.current !== null) clearTimeout(noChangeTimerRef.current)
            setNoChangeHint(true)
            noChangeTimerRef.current = setTimeout(() => {
              noChangeTimerRef.current = null
              setNoChangeHint(false)
            }, 2500)
          },
        }
        LIVE_MOUNTS.set(key, mount)
        return () => {
          if (noChangeTimerRef.current !== null) {
            clearTimeout(noChangeTimerRef.current)
            noChangeTimerRef.current = null
          }
          if (LIVE_MOUNTS.get(key) === mount) LIVE_MOUNTS.delete(key)
        }
      }, [sessionId, setDraft])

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
      }, [text, backup])

      // 取消确认框只在「仍在生成」时有意义；请求收尾就收起，避免残留误导。
      useEffect(() => {
        if (!loading) setConfirmCancel(false)
      }, [loading])

      // 菜单：外部点击 / Esc / 失焦 / 滚动关闭。
      useEffect(() => {
        if (!menuOpen) return undefined
        const onPointerDown = (event) => {
          if (wrapRef.current !== null && wrapRef.current.contains(event.target)) return
          setMenuOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          // 菜单在最上层时独占 Esc，防止同时触发下层 PreviewDock 关闭并丢弃补全结果。
          event.preventDefault()
          event.stopPropagation()
          setMenuOpen(false)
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
        if (!menuOpen || loading) setHoveredStyle(undefined)
      }, [menuOpen, loading])

      // 悬停/聚焦某档位时，量一次菜单位置，决定说明框放左还是放右。
      useEffect(() => {
        if (!menuOpen || hoveredStyle === undefined || loading) {
          setPopover(undefined)
          return
        }
        setPopover(popoverPlacement(wrapRef.current, menuRef.current))
      }, [menuOpen, hoveredStyle, loading])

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

      const trigger = useCallback(() => {
        if (typeof setDraft !== 'function') return
        const original = text
        if (original.trim() === '') return
        setMenuOpen(false)
        polishRequest({ sessionId, text: original, style: styleId, mode: modeId, t })
      }, [setDraft, text, sessionId, styleId, modeId, t])

      const revert = useCallback(() => {
        if (typeof setDraft !== 'function' || backup === undefined) return
        awaitingApplyRef.current = false
        setDraft(backup.before)
        setBackup(undefined)
      }, [setDraft, backup])

      if (typeof setDraft !== 'function') return null
      const reverting = backup !== undefined && !loading

      const styleLabel = t(`style.${styleId}`)
      const label = loading
        ? t('polishing')
        : reverting
          ? t('revert')
          : errored
            ? entry.error || t('failed')
            : !hasContent
              ? t('empty')
              : `${t('tooltip')} · ${styleLabel} · ${t(`mode.${modeId}`)}`
      const disabled = loading ? false : busy || !hasContent
      // 生成中单击先弹确认框；禁点态保留焦点以便键盘 Shift+F10/ContextMenu 打开菜单，左键/回车静默忽略。
      const onClick = loading
        ? () => setConfirmCancel(true)
        : disabled
          ? undefined
          : reverting
            ? revert
            : trigger

      // 当前该显示哪一档的说明框（三个条件都满足才显示）。
      const infoStyle =
        menuOpen && !loading && hoveredStyle !== undefined && popover !== undefined
          ? hoveredStyle
          : undefined

      const menu =
        menuOpen && !loading
          ? h(WitMenu, {
              styleId,
              modeId,
              previewOn,
              infoStyle,
              menuRef,
              t,
              onChooseStyle: chooseStyle,
              onChooseMode: chooseMode,
              onTogglePreview: setPreviewDock,
              onHoverStyle: setHoveredStyle,
            })
          : null

      return h(
        'span',
        {
          className: 'dsh-pw-wrap',
          ref: wrapRef,
          onMouseEnter: () => setHovering(true),
          onMouseLeave: () => setHovering(false),
          onContextMenu: (event) => {
            event.preventDefault()
            if (loading) return
            setMenuOpen((open) => !open)
          },
        },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-pw-button',
            'data-state': loading ? 'loading' : reverting ? 'revert' : 'idle',
            'data-style': styleId,
            'data-dsh-prompt-wit': '',
            onClick,
            onKeyDown: (event) => {
              if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault()
                if (!loading) setMenuOpen((open) => !open)
              }
            },
            'aria-disabled': disabled ? 'true' : undefined,
            title: label,
            'aria-label': label,
            'aria-haspopup': loading ? 'dialog' : 'menu',
            'aria-expanded': loading ? confirmCancel : menuOpen,
          },
          loading ? h(LoadingSpinner) : reverting ? h(RevertIcon) : h(SparkIcon),
        ),
        // 草稿已清晰无需修改时的短暂轻提示。
        !loading && noChangeHint
          ? h(
              'span',
              {
                className: 'dsh-pw-cancel-hint',
                role: 'status',
                'data-dsh-pw-no-change': '',
              },
              t('noChange'),
            )
          : null,
        // 生成中的悬浮引导：告诉用户「再点一下可以取消」，但不拦点击。
        loading && hovering && !confirmCancel
          ? h(
              'span',
              { className: 'dsh-pw-cancel-hint', 'data-dsh-pw-cancel-hint': '' },
              t('cancelHint'),
            )
          : null,
        // 再点一下才弹确认框；点「取消」才真正 aborted，「继续」继续跑。
        loading && confirmCancel
          ? h(
              'div',
              {
                className: 'dsh-pw-confirm',
                role: 'dialog',
                'aria-label': t('cancelConfirmTitle'),
                'data-dsh-pw-cancel-confirm': '',
              },
              h('div', { className: 'dsh-pw-confirm-title' }, t('cancelConfirmTitle')),
              h(
                'div',
                { className: 'dsh-pw-confirm-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-pw-btn dsh-pw-btn-primary',
                    'data-dsh-pw-cancel-yes': '',
                    onClick: () => cancelPolish(sessionId),
                  },
                  t('cancelConfirmYes'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-pw-btn',
                    'data-dsh-pw-cancel-no': '',
                    onClick: () => setConfirmCancel(false),
                  },
                  t('cancelConfirmNo'),
                ),
              ),
            )
          : null,
        menu,
        infoStyle !== undefined
          ? h(StyleInfoPopover, {
              styleId: infoStyle,
              left: popover.left,
              top: popover.top,
              t,
            })
          : null,
      )
    }

    /**
     * 注册本插件所有 Slot 占位。抽成函数，让 apply 保持精简（并避免单函数过长告警）。
     */
    function registerEntries(ctx, t) {
      // 输入框右侧的「妙思」按钮。
      ctx.slots.inject('conversation.input.right', () =>
        ctx.slots.register(
          { name: 'conversation.input.right', id: 'prompt-wit', order: 20, inject: () => ({ t }) },
          PolishButton,
        ),
      )
      // 功能 A：补全结果的可编辑预览条（默认关；有结果时会自动展开，开关在设置里）。
      // 挂在 input.overlay（卡片内锚点）而非 input.dock（内容区全宽）——后者会把预览放到内容区顶部、
      // 远离输入框且宽度对不上（旧 bug）。overlay 子项按 bottom:100%+gap 贴卡片上沿、宽度随卡片。
      ctx.slots.inject('conversation.input.overlay', () =>
        ctx.slots.register(
          {
            name: 'conversation.input.overlay',
            id: 'prompt-wit-preview',
            order: 5,
            inject: () => ({ t }),
          },
          PreviewDock,
        ),
      )
      // 通用设置行（挂在「设置 → 通用」，不再占用左侧一级设置导航与默认齿轮图标）。
      ctx.slots.inject('settings.general.item', () =>
        ctx.slots.register(
          {
            name: 'settings.general.item',
            id: 'prompt-wit-preview-setting',
            order: 40,
            inject: () => ({ t }),
          },
          PromptWitGeneralRow,
        ),
      )
      // 会话行左侧标记：该会话有 done/error 结果时占状态圆点那一格，否则整行原样。
      ctx.slots.inject('sidebar.session.row.leading', () =>
        ctx.slots.register(
          {
            name: 'sidebar.session.row.leading',
            id: 'prompt-wit-mark',
            order: 15,
            inject: () => ({ t }),
          },
          SessionPolishMark,
        ),
      )
      // 会话行悬浮卡片文案：讲清「补全完成了/失败了，点会话去看/重试」。
      ctx.slots.inject('sidebar.session.row.hover', () =>
        ctx.slots.register(
          {
            name: 'sidebar.session.row.hover',
            id: 'prompt-wit-hover',
            order: 15,
            inject: () => ({ t }),
          },
          SessionPolishHover,
        ),
      )
    }

    const LOCALE_DICTS = {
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
        'style.desc.balanced': '补齐目标、范围、约束、期望输出；完整但不注水，适合大多数日常需求。',
        'style.mag.balanced': '量级：视草稿清晰度补充缺口，通常为原草稿 1–2 倍。',
        'style.lv.concise': '短',
        'style.desc.concise': '在保证不被误解的前提下尽量短，能省则省。',
        'style.mag.concise': '四档中最精简，清晰草稿基本原样保留。',
        'style.lv.detailed': '长',
        'style.desc.detailed': '显式分节：任务 / 上下文 / 约束 / 输出格式，结构最完整。',
        'style.mag.detailed': '最长，条目最多。',
        'style.lv.code': '偏长',
        'style.desc.code': '面向编码助手：补语言/运行时、输入输出、边界情况、验证方式。',
        'style.mag.code': '偏长，带结构化代码要求。',
        modeMenu: '补全方式',
        'mode.two-step': '两步（更准）',
        'mode.one-step': '一步（更快）',
        settingsTitle: '妙思 Prompt Wit',
        previewTitle: '妙思补全预览 · 可编辑',
        adoptSend: '采用并发送',
        adoptOnly: '仅替换草稿',
        cancelPreview: '取消',
        previewToggle: '补全后显示可编辑预览条',
        previewHint: '关闭时直接回填输入框（可一键回退）；开启后先在输入框上方预览编辑',
        previewTabPreview: '预览',
        previewTabEdit: '编辑',
        previewTitleError: '妙思补全失败',
        staleTitle: '妙思补全结果 · 草稿已修改',
        staleWarning: '你的草稿已修改，采用会覆盖当前草稿',
        overwriteSend: '覆盖并发送',
        overwriteOnly: '仅替换草稿',
        discard: '放弃',
        retry: '重试',
        noChange: '草稿已足够清晰，无需补全',
        mdCopy: '复制',
        mdCopied: '已复制',
        mdFootnotes: '脚注',
        cancelHint: '点击取消',
        cancelConfirmTitle: '是否取消补全？',
        cancelConfirmYes: '取消',
        cancelConfirmNo: '继续',
        markDone: '妙思补全已完成',
        markError: '妙思补全失败',
        hoverDone: '妙思补全已完成 · 点击会话查看',
        hoverError: '妙思补全失败 · 点击会话重试',
        'err.no_model': '当前会话还没有可用模型，无法补全',
        'err.busy': '该会话已有一个补全在途，请稍候',
        'err.rate_limited': '调用太频繁，请稍后再试',
        'err.aborted': '已取消或超时',
        'err.fidelity_failed': '改写没有逐字保留原文事实，草稿保持不变',
        'err.not_completed': '模型只是原样复述草稿，没有补全；草稿保持不变',
        'err.tool_calls': '模型试图调用工具，未产出提示词；草稿保持不变',
        'err.tool_call_leak': '模型试图调用工具，未产出提示词；草稿保持不变',
        'err.empty_result': '模型没有返回文本',
        'err.empty_input': '草稿为空',
        'err.too_long': '草稿超过最大字符上限，请精简后再试',
        'err.draft_too_vague': '草稿里没有可补全的文字内容，请写清楚要做什么',
        'err.invalid_request': '请求格式无效或超过大小上限',
        'err.internal': '服务内部错误，请稍后再试',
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
        'style.mag.balanced': 'Length: fills only missing details, typically 1–2× the draft.',
        'style.lv.concise': 'Short',
        'style.desc.concise': 'As terse as possible without ambiguity.',
        'style.mag.concise': 'Shortest of the four; clear drafts stay essentially as-is.',
        'style.lv.detailed': 'Long',
        'style.desc.detailed': 'Explicit sections: task, context, constraints, output format.',
        'style.mag.detailed': 'Longest, most items.',
        'style.lv.code': 'Full',
        'style.desc.code': 'For coding: language, inputs/outputs, edge cases, verification.',
        'style.mag.code': 'Long, with structured code requirements.',
        modeMenu: 'Completion mode',
        'mode.two-step': 'Two-step (better)',
        'mode.one-step': 'One-step (faster)',
        settingsTitle: 'Prompt Wit',
        previewTitle: 'Prompt Wit preview · editable',
        adoptSend: 'Adopt & send',
        adoptOnly: 'Replace draft only',
        cancelPreview: 'Cancel',
        previewToggle: 'Show editable preview bar after completion',
        previewHint:
          'Off writes directly into the composer (with one-click revert); on opens an editable preview above it.',
        previewTabPreview: 'Preview',
        previewTabEdit: 'Edit',
        previewTitleError: 'Prompt Wit polish failed',
        staleTitle: 'Prompt Wit result · draft changed',
        staleWarning: 'Your draft changed; adopting overwrites the current draft',
        overwriteSend: 'Overwrite & send',
        overwriteOnly: 'Replace draft only',
        discard: 'Discard',
        retry: 'Retry',
        noChange: 'Draft is already clear — no changes needed',
        mdCopy: 'Copy',
        mdCopied: 'Copied',
        mdFootnotes: 'Footnotes',
        cancelHint: 'Click to cancel',
        cancelConfirmTitle: 'Cancel polishing?',
        cancelConfirmYes: 'Cancel',
        cancelConfirmNo: 'Continue',
        markDone: 'Prompt Wit polish done',
        markError: 'Prompt Wit polish failed',
        hoverDone: 'Prompt Wit polish done · click the session to view',
        hoverError: 'Prompt Wit polish failed · click the session to retry',
        'err.no_model': 'No model available for this session',
        'err.busy': 'A polish request is already running for this session',
        'err.rate_limited': 'Too many requests — please try again shortly',
        'err.aborted': 'Cancelled or timed out',
        'err.fidelity_failed': 'Original facts were not preserved verbatim; draft left unchanged',
        'err.not_completed': 'Model echoed the draft without completing it; draft left unchanged',
        'err.tool_calls':
          'Model attempted a tool call instead of writing a prompt; draft left unchanged',
        'err.tool_call_leak':
          'Model attempted a tool call instead of writing a prompt; draft left unchanged',
        'err.empty_result': 'Model returned no text',
        'err.empty_input': 'Draft is empty',
        'err.too_long': 'Draft exceeds the maximum length limit',
        'err.draft_too_vague': 'Draft has no actionable text to complete',
        'err.invalid_request': 'Invalid request payload or size limit exceeded',
        'err.internal': 'Internal server error — please try again',
      },
    }

    return {
      name: 'prompt-wit-client',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, LOCALE_DICTS), 'prompt-wit: dictionaries')
        const t = ctx.locale.bind(NS)
        // 全局注入一份样式，确保「设置 → 通用」、侧边栏标记与输入框按钮在任意视图下都带样式。
        ctx.effect(() => {
          if (typeof document === 'undefined') return undefined
          const style = document.createElement('style')
          style.setAttribute('data-plugin', '@metal-huang/dsh-prompt-wit')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'prompt-wit: styles')
        registerEntries(ctx, t)
      },
    }
  },
})
