/**
 * 妙思 Prompt Wit — Host half.
 *
 * 一条本机回环 HTTP 路由，把输入框的简略草稿「补全」成一段完整、明确的提示词。
 * 核心是「补全」不是「改写」：用上下文先理解真实意图，再补全。
 *
 * 默认路径（两步：理解 → 补全）：
 *   1) 理解步：`messages = session.deriveMessages()` + 一条"只讲理解、不带工具"的 user 消息，
 *      用同一 provider/model 发 `ctx.llm.stream()`，拿到"理解"；
 *   2) 补全步：独立调用（FALLBACK_SYSTEM_PROMPT + 带 <understanding> 的 user 消息）据理解补全，
 *      产出最终提示词。
 *   全程 **不 `session.append`、不新增 turn**，不脏主会话。
 * 无会话时退回独立调用一次性基线；全权限 fork 子代理默认关闭（安全红线）。
 *
 * 其它：风格档位、事实保真校验（不合格纠正重试一次）、生成中可取消、结果回填可一键回退、
 * 草稿 XML 转义防注入、同会话仅 1 个在途补全。路由由 GUI 同一个 `webServer` 提供，浏览器同源调用。
 *
 * 行为与外层工具（dsh-prompt-polish 等）一致；路由由 GUI 同一个 `webServer` 提供，无需额外凭据。
 *
 * 本模块刻意不从 harness 包里 import：workspace 安装的 bundle 解析裸导入是相对
 * workspace 而非运行安装的，所以这里只用 `llm` / `webServer` 服务文档化的普通
 * 结构来拼请求与消费流。
 *
 * @module @metal-huang/dsh-prompt-wit
 */

import { detectDraftLocale, pickStyle, systemPromptFor } from './src/prompts/system.js'
import { buildInstruction } from './src/prompts/instruction.js'
import { buildUnderstandingInstruction } from './src/prompts/understanding.js'

export {
  detectDraftLocale,
  pickStyle,
  systemPromptFor,
  buildInstruction,
  buildUnderstandingInstruction,
}

/** 硬依赖服务：`connection`（跨端鉴权 `/api` 路由，Web/桌面通用）与 `llm`（发请求）。 */
export const inject = ['connection', 'llm']

/** 本插件独占的 Connection Fetch 路由（自动受宿主 Host/Origin 围栏与会话鉴权保护）。 */
const ROUTE_PATH = '/api/dsh-prompt-wit/polish'

/** 一次请求体的上限（一份草稿，不是整篇文档）。 */
const MAX_BODY_BYTES = 256 * 1024

/** 一次旁路调用（含两步理解+补全+可选保真重试）的兜底截止时间。 */
const DEFAULT_TIMEOUT_MS = 120_000

/** AbortSignal.timeout / setTimeout 合法上限（32 位有符号毫秒最大值）。 */
const MAX_TIMEOUT_MS = 2_147_483_647

/** 一条只用于本次请求的 user 消息（llm 服务的普通消息结构）。 */
function instructionMessage(draft, styleId, mode, understanding) {
  return {
    id: `prompt-wit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    role: 'user',
    content: [{ type: 'text', text: buildInstruction(draft, styleId, { mode, understanding }) }],
    source: { kind: 'user' },
  }
}

/**
 * 从文本里抽「必须逐字保留」的硬事实：URL、反引号片段、引号内文本、路径、
 * 带点的版本号、独立数字、camelCase / snake_case 标识符。普通词不在其列——
 * 那正是改写要动的东西。
 * @param {string} text - 原始草稿。
 * @returns {string[]} 去重后的 token，长的在前。
 */
export function factTokens(text) {
  const found = new Set()
  const patterns = [
    // URL：遇到空白、HTML 括角、引号、反引号或中英文标点即止，避免把后面的正文吞进来。
    /https?:\/\/[^\s<>)\]}"'`，。；：、）】」』]+/gu,
    /`([^`\n]{1,60})`/gu,
    /"([^"\n]{1,60})"/gu,
    /“([^”\n]{1,60})”/gu,
    /(?:[A-Za-z]:)?[\\/][\p{L}\p{N}_.@-]+(?:[\\/][\p{L}\p{N}_.@-]+)+/gu,
    // 版本号：v0.2.2-rc.3 / 1.2.3 / 3.1 等（可带后缀），放在通用数字前先抓整串。
    /\bv?\d+(?:\.\d+)+(?:[-+][\w.]+)*/giu,
    /\b\d+\b/gu,
    /\b[a-z]+[A-Z][A-Za-z0-9]*\b/gu,
    /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/gu,
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const token = (match[1] ?? match[0]).trim().replace(/[.,;:!?]+$/u, '')
      if (token.length > 0) found.add(token)
    }
  }
  return [...found].sort((a, b) => b.length - a.length)
}

/**
 * 事实保真校验：硬事实逐字保留。
 * @param {string} input - 原始草稿。
 * @param {string} output - 改写结果。
 * @returns {{ ok: boolean, missing: string[] }}
 */
export function fidelityCheck(input, output) {
  const missing = []
  for (const token of factTokens(input)) {
    const boundary = /^\d+$/u.test(token)
      ? '\\d'
      : /^[A-Za-z][A-Za-z0-9_]*$/u.test(token)
        ? '[A-Za-z0-9_]'
        : undefined
    const preserved =
      boundary === undefined
        ? output.includes(token)
        : new RegExp(`(?<!${boundary})${token}(?!${boundary})`, 'u').test(output)
    if (!preserved) missing.push(token)
  }
  return { ok: missing.length === 0, missing }
}

/** 判断整段文本是否仅被单一最外层代码围栏包裹；若中间已闭合（多代码块）则不剥离。 */
function stripSingleOuterFence(out) {
  const lines = out.split('\n')
  if (lines.length < 3) return out
  const open = /^(`{3,}|~{3,})[^\n]*$/u.exec(lines[0].replace(/\r$/u, ''))
  if (open === null) return out
  const char = open[1][0]
  const len = open[1].length
  const isClose = (line) => {
    const m = /^(`{3,}|~{3,})[ \t]*$/u.exec(line.replace(/\r$/u, ''))
    return m !== null && m[1][0] === char && m[1].length >= len
  }
  if (!isClose(lines[lines.length - 1])) return out
  for (let i = 1; i < lines.length - 1; i += 1) {
    if (isClose(lines[i])) return out
  }
  return lines.slice(1, -1).join('\n').trim()
}

/** 去掉模型可能仍加的包裹：单一最外层代码围栏；只剥「成对」的首尾引号（不误伤合法的单个引号）。 */
export function cleanResult(text) {
  let out = stripSingleOuterFence(String(text).trim())
  const closing = { '"': '"', "'": "'", '“': '”', '‘': '’' }
  if (out.length >= 2 && closing[out[0]] === out[out.length - 1]) out = out.slice(1, -1).trim()
  return out
}

/**
 * 把补全正文按 Markdown ATX 标题切成小节，供下游按结构消费（方案 B1：主机侧结构化）。
 * 纯函数、确定性、不依赖模型：没有标题时返回空数组（消费方回退整段 text）；
 * 首个标题前的非空内容作为 name 为 '' 的引言节；代码围栏里的 `#` 不当标题。
 * @param {string} text 补全正文。
 * @returns {Array<{ name: string, content: string }>}
 */
export function splitSections(text) {
  const lines = String(text ?? '').split('\n')
  const sections = []
  let current = null
  let fence = null
  let hasHeading = false
  const flush = () => {
    if (current === null) return
    // 只裁掉节首末的空行，保留首行缩进（缩进代码块/续行有意义）；不对内容整体 trim。
    const raw = current.content
    let start = 0
    let end = raw.length
    while (start < end && raw[start].trim() === '') start += 1
    while (end > start && raw[end - 1].trim() === '') end -= 1
    let content = raw.slice(start, end).join('\n')
    // 容忍 CRLF：末行可能残留一个 \r，去掉它（内容原样保留，只规范行尾）。
    content = content.replace(/\r$/u, '')
    if (current.name === '' && content === '') return
    sections.push({ name: current.name, content })
  }
  for (const line of lines) {
    // CRLF：按 \n 切行后行尾可能残留 \r，识别标题/围栏时先剥掉；内容仍按原样保留。
    const scan = line.endsWith('\r') ? line.slice(0, -1) : line
    // 围栏按「字符 + 长度」配对：只有同字符、长度不短于开启、且其后只剩空白的行才算闭合。
    // 否则 ``` 内的 ~~~ 或 ```not-close 会被误当闭合，把后面的标题也吞进代码块。
    const fenceMark = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(scan)
    if (fence === null) {
      if (fenceMark !== null) fence = { char: fenceMark[1][0], len: fenceMark[1].length }
    } else if (
      fenceMark !== null &&
      fenceMark[1][0] === fence.char &&
      fenceMark[1].length >= fence.len &&
      fenceMark[2].trim() === ''
    ) {
      fence = null
    }
    // ATX 标题允许内容前 1–3 个空格；名称剥掉可选的结尾 # 序列（`## Title ##` → Title）。
    const heading = fence === null ? /^ {0,3}#{1,6}(?:[ \t]+(.*?))?[ \t]*$/u.exec(scan) : null
    if (heading !== null) {
      hasHeading = true
      flush()
      const name = (heading[1] ?? '').replace(/[ \t]+#+[ \t]*$/u, '').trim()
      current = { name, content: [] }
    } else if (current === null) {
      if (line.trim() === '') continue
      current = { name: '', content: [line] }
    } else {
      current.content.push(line)
    }
  }
  // 完全没有标题时不切分：消费方回退整段 text（避免把纯文本误报成一个无名的「节」）。
  if (!hasHeading) return []
  flush()
  return sections
}

/** 补全成功时宿主可确定性地补出的提示项（不靠模型自述，方案 B1）。 */
export function buildWarnings(result) {
  const warnings = []
  if (result?.noChange === true) warnings.push({ code: 'no_change' })
  if (result?.fidelity === 'corrected') warnings.push({ code: 'fidelity_corrected' })
  return warnings
}

/**
 * 把一次成功结果补成「可解析、可扩展」的 JSON：新增 sections / warnings / fidelityDetail。
 * 纯加法——保留原字段（含原字符串 fidelity），失败结果不扩展。模型输出仍是纯文本。
 * @param {object} result polish 结果对象。
 * @returns {object} 要合并进响应的额外字段（失败时为空对象）。
 */
export function buildResultExtras(result) {
  if (result === null || typeof result !== 'object' || result.ok !== true) return {}
  const text = typeof result.text === 'string' ? result.text : ''
  const rawStatus = typeof result.fidelity === 'string' ? result.fidelity : null
  const status =
    rawStatus === 'ok' || rawStatus === 'skipped' || rawStatus === 'corrected' ? rawStatus : null
  return {
    sections: splitSections(text),
    warnings: buildWarnings(result),
    fidelityDetail: { status, skipped: status === 'skipped', corrected: status === 'corrected' },
  }
}

/** 提前拒绝声明长度已超过上限的请求体。 */
function isDeclaredOversized(request) {
  const declared = Number(request.headers?.get?.('content-length'))
  return Number.isFinite(declared) && declared > MAX_BODY_BYTES
}

/** 逐块读 ReadableStream 直到结束或超限；超限时立即 cancel 并返回 undefined。 */
async function collectBoundedChunks(reader) {
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks, total).toString('utf8')
    total += value.byteLength
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {})
      return undefined
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
  }
}

/** 按字节上限流式读取 WHATWG Request 正文为 UTF-8 字符串；超限或读取失败立即 cancel 并返回 undefined。 */
async function readBoundedUtf8(request) {
  if (isDeclaredOversized(request)) {
    await request.body?.cancel?.().catch(() => {})
    return undefined
  }
  if (request.body === null || request.body === undefined) return ''
  const reader = request.body.getReader()
  try {
    return await collectBoundedChunks(reader)
  } catch {
    await reader.cancel().catch(() => {})
    return undefined
  }
}

/** 从 WHATWG Request 流式读受字节上限约束的 JSON 请求体；超限或非法返回 undefined。 */
async function readJsonRequest(request) {
  const raw = await readBoundedUtf8(request)
  if (raw === undefined) return undefined
  if (raw.trim() === '') return {}
  try {
    const value = JSON.parse(raw)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** 当前会话的 Session（拿不到返回 undefined）。 */
function sessionOf(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  try {
    const agents = ctx.get('agents')
    const agent = agents?.get?.(sessionId)
    return agent?.session ?? undefined
  } catch {
    return undefined
  }
}

/** 会话自身 durable 的 modelSelection 投影，用于降级时的 provider/model。 */
function sessionSelection(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  try {
    const agents = ctx.get('agents')
    const projections = ctx.get('sessionProjections')
    if (agents === undefined || projections === undefined) return undefined
    const agent = agents.get(sessionId)
    if (!agent) return undefined
    const state = projections.stateOf(agent.session, 'modelSelection')
    const selection = state?.pending ?? state?.lastUsed
    if (selection === null || selection === undefined) return undefined
    if (typeof selection.provider !== 'string' || typeof selection.model !== 'string')
      return undefined
    return {
      provider: selection.provider,
      model: selection.model,
      reasoningEffort:
        typeof selection.reasoningEffort === 'string' ? selection.reasoningEffort : undefined,
    }
  } catch {
    return undefined
  }
}

/** profile 默认选择（无会话级选择时兜底）。 */
function defaultSelection(ctx) {
  try {
    const current = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (current === undefined || current === null) return undefined
    if (typeof current.provider !== 'string' || typeof current.model !== 'string') return undefined
    return {
      provider: current.provider,
      model: current.model,
      reasoningEffort:
        typeof current.reasoningEffort === 'string' ? current.reasoningEffort : undefined,
    }
  } catch {
    return undefined
  }
}

/** 综合会话投影 / 客户端上报 / profile 默认，挑一个可用的路由。 */
function chooseFallbackSelection(ctx, request) {
  const fromClient =
    typeof request.provider === 'string' &&
    typeof request.model === 'string' &&
    request.provider !== '' &&
    request.model !== ''
      ? {
          provider: request.provider,
          model: request.model,
          reasoningEffort:
            typeof request.reasoningEffort === 'string' ? request.reasoningEffort : undefined,
        }
      : undefined
  for (const candidate of [
    sessionSelection(ctx, request.sessionId),
    fromClient,
    defaultSelection(ctx),
  ]) {
    if (candidate !== undefined) return candidate
  }
  return undefined
}

/** 这条消息是否带 tool-call 块。 */
function hasToolCall(message) {
  if (!message || message.role !== 'assistant' || !Array.isArray(message.content)) return false
  return message.content.some((block) => block?.type === 'tool-call')
}

/**
 * 取会话的完整消息前缀，并去掉末尾「还没有工具结果」的 assistant tool-call。
 * 空闲会话里末尾通常是 assistant 文本或 user 消息，原样保留；只有当用户恰好在主会话
 * 一个工具调用执行途中触发润色时才会裁掉那一条——否则会发出「工具调用没有结果」的
 * 非法序列（DeepSeek 适配器会直接 INVALID_REQUEST）。
 * @param {object} session - 当前会话。
 * @returns {object[]} 可安全重放的消息前缀。
 */
export function safeBoundaryMessages(session) {
  const boundary = [...session.deriveMessages()]
  while (boundary.length > 0 && hasToolCall(boundary[boundary.length - 1])) boundary.pop()
  return boundary
}

/**
 * 独立调用一次性补全请求（基线）。无父上下文、无工具、单次调用——实测最稳的兜底。
 * （旧 cache-prefix「完整前缀+全套 tools+agent 人设」路径实测会扮成 Agent 跑偏，已移除。）
 * @returns {{ request: object, mode: 'baseline', provider: string, model: string } | { error: object }}
 */
export function buildPolishRequest(ctx, session, request, draft, styleId, signal) {
  const selection = chooseFallbackSelection(ctx, request)
  if (selection === undefined) {
    return { error: { ok: false, code: 'no_model', error: '当前会话还没有可用模型，无法补全' } }
  }
  const req = {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: selection.reasoningEffort }),
    messages: [instructionMessage(draft, styleId, 'baseline')],
    system: systemPromptFor(detectDraftLocale(draft)),
    ...(session?.id === undefined ? {} : { sessionId: session.id }),
    signal,
  }
  return { request: req, mode: 'baseline', provider: selection.provider, model: selection.model }
}

/** 模式 A 第 2 步的请求：独立调用用的 system + 带 <understanding> 的 user 消息。 */
function buildStep2Request(ctx, session, request, draft, styleId, understanding, signal) {
  const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : undefined
  const selection = header?.config ?? chooseFallbackSelection(ctx, request)
  if (selection === undefined) {
    return { error: { ok: false, code: 'no_model', error: '当前会话还没有可用模型，无法补全' } }
  }
  const hasUnderstanding = typeof understanding === 'string' && understanding.trim() !== ''
  const req = {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: selection.reasoningEffort }),
    // 理解步失败时没有 understanding，就按"仅凭草稿补全"的 baseline 调用方式说明，避免说"见 <understanding>"却无此块。
    messages: [
      instructionMessage(draft, styleId, hasUnderstanding ? 'step2' : 'baseline', understanding),
    ],
    system: systemPromptFor(detectDraftLocale(draft)),
    ...(session?.id === undefined ? {} : { sessionId: session.id }),
    signal,
  }
  return { request: req, provider: selection.provider, model: selection.model }
}

/**
 * 模式 A（主模式）：两步——①主上下文里只做"理解"（不带工具）→ ②独立调用据"理解"补全。
 * 这是默认路径：用上上下文、又不让模型在带工具的调用方式上自主行动。
 */
async function polishViaTwoStep(ctx, session, request, draft, styleId, signal, options) {
  const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : undefined
  const selection = header?.config ?? chooseFallbackSelection(ctx, request)
  if (selection === undefined)
    return { ok: false, code: 'no_model', error: '当前会话还没有可用模型，无法补全' }
  const base = {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: selection.reasoningEffort }),
  }

  // 第 1 步：就地理解（完整上下文，不带 tools）。
  let understanding = ''
  try {
    const uMsg = {
      id: `prompt-wit-u-${Date.now().toString(36)}`,
      role: 'user',
      content: [{ type: 'text', text: buildUnderstandingInstruction(draft) }],
      source: { kind: 'user' },
    }
    const req1 = {
      ...base,
      messages: [...safeBoundaryMessages(session), uMsg],
      sessionId: session.id,
      signal,
    }
    const u = await callModel(ctx, req1, signal)
    if (signal.aborted) return u
    if (u.ok) understanding = u.text
  } catch {
    if (signal.aborted) return { ok: false, code: 'aborted', error: '已取消或超时' }
    /* 理解步失败不影响主流程，第 2 步仍可仅凭草稿补全 */
  }

  // 第 2 步：独立调用补全。
  const step2 = buildStep2Request(ctx, session, request, draft, styleId, understanding, signal)
  if (step2.error !== undefined) return step2.error
  const res = await runGuarded(ctx, step2.request, draft, styleId, options, signal)
  return { ...res, provider: base.provider, model: base.model, usedContext: understanding !== '' }
}

/**
 * 模式 B：沿用当前对话·一步——完整上下文 + 一条补全指令，一次调用直接出最终提示词。
 * 调用方式是「沿用当前对话」：会话自身的 system 已在 deriveMessages 头部，故请求里**不加 `system`、不带 tools**
 * （加 FALLBACK_SYSTEM_PROMPT 会与主人设打架）；也不做理解步，只发一次 `llm.stream`。
 * 实测同主题草稿下易被上下文带偏，故不作默认（需通过右键菜单主动切换）。
 */
async function polishViaOneStep(ctx, session, request, draft, styleId, signal, options) {
  const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : undefined
  const selection = header?.config ?? chooseFallbackSelection(ctx, request)
  if (selection === undefined)
    return { ok: false, code: 'no_model', error: '当前会话还没有可用模型，无法补全' }
  const req = {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: selection.reasoningEffort }),
    messages: [...safeBoundaryMessages(session), instructionMessage(draft, styleId, 'one-step')],
    sessionId: session.id,
    signal,
  }
  const res = await runGuarded(ctx, req, draft, styleId, options, signal)
  return { ...res, provider: selection.provider, model: selection.model, usedContext: true }
}

/**
 * 剥掉模型可能输出的工具调用痕迹。本次请求不带 tools，正常不该出现；但模型偶发会
 * 幻觉出 DSML / 函数调用标记（尤其"沿用当前对话"看到过工具调用历史时），需清掉以免污染结果。
 * @param {string} text 模型输出文本
 * @returns {string} 去掉工具调用块后的文本
 */
export function stripToolCalls(text) {
  let s = String(text)
  // 代码围栏里的工具调用
  s = s.replace(/```(?:tool|tool_call|tool-call|function_call|functions?)[\s\S]*?```/giu, '')
  // 成对标签块：<tool_call>…</tool_call>、<function_calls>…</function_calls>、<｜｜DSML｜｜…>…</｜｜DSML｜｜…>
  s = s.replace(
    /<[^>\n]*(?:tool_call|tool_calls|function_calls?|DSML)[^>\n]*>[\s\S]*?<\/[^>\n]*(?:tool_call|tool_calls|function_calls?|DSML)[^>\n]*>/giu,
    '',
  )
  // 单个特殊 token（如 <｜tool...｜>、<|...|>）
  s = s.replace(/<[｜|][^<>]*?[｜|]>/gu, '')
  // 行首残留的 <｜…/ <|…
  s = s.replace(/^\s*<[｜|].*$/gmu, '')
  return s.replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 发一次调用并收集文本 + usage。
 * @returns {{ ok: true, text: string, usage?: object } | { ok: false, code: string, error: string }}
 */
async function callModel(ctx, request, signal) {
  let output = ''
  let usage
  let finish
  let sawToolCall = false
  try {
    signal.throwIfAborted()
    for await (const chunk of ctx.llm.stream(request)) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') output += chunk.text
      else if (chunk?.type === 'tool-call-delta') sawToolCall = true
      else if (chunk?.type === 'usage') usage = chunk.usage
      else if (chunk?.type === 'finish') finish = chunk.reason
    }
  } catch (error) {
    return {
      ok: false,
      code: signal.aborted ? 'aborted' : 'llm_error',
      error: error instanceof Error ? error.message : String(error),
    }
  }
  if (signal.aborted) return { ok: false, code: 'aborted', error: '已取消或超时' }
  if (finish?.kind === 'error') {
    return { ok: false, code: 'llm_error', error: finish.failure?.message ?? '模型调用失败' }
  }
  if (finish?.kind === 'aborted') {
    return { ok: false, code: 'aborted', error: finish.failure?.message ?? '已取消' }
  }
  const hadToolFinish = finish?.kind === 'tool-calls'
  const cleaned = stripToolCalls(cleanResult(output))
  const toolMarkLeft = /DSML|<｜|<tool_calls?|<function_calls?/iu.test(cleaned)
  if (hadToolFinish || (sawToolCall && cleaned === '') || toolMarkLeft) {
    return {
      ok: false,
      code: 'tool_calls',
      error: '模型试图调用工具，未产出提示词；草稿保持不变',
      usage,
    }
  }
  if (cleaned === '') {
    return { ok: false, code: 'empty_result', error: '模型没有返回文本', usage }
  }
  return { ok: true, text: cleaned, usage }
}

/** 保真校验失败时，重试携带的纠正说明（XML 包裹，按草稿语言选中文或英文）。 */
export function correctionNote(check, locale = 'zh') {
  if (locale !== 'zh') {
    const lines = [
      '<correction>',
      'The previous completion failed fidelity verification. Fix it strictly as follows:',
    ]
    if (check.missing.length > 0) {
      lines.push(
        `1. These original tokens were dropped — restore them verbatim without modification: ${check.missing
          .map((token) => `«${token}»`)
          .join(', ')}`,
      )
    }
    lines.push(
      '2. Return only the corrected prompt text, with no explanation and no tool calls.',
      '</correction>',
    )
    return lines.join('\n')
  }
  const lines = ['<correction>', '上一次补全没有通过保真校验，请严格按下面修正：']
  if (check.missing.length > 0) {
    lines.push(
      `1. 这些原始 token 丢了，请把它们逐字原样补回、不要改动：${check.missing
        .map((token) => `«${token}»`)
        .join('、')}`,
    )
  }
  lines.push('2. 只返回修正后的提示词正文，不要任何解释。', '</correction>')
  return lines.join('\n')
}

/** 一条追加给纠正重试的 user 消息。 */
function correctionMessage(check, locale) {
  return {
    id: `prompt-wit-fix-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    role: 'user',
    content: [{ type: 'text', text: correctionNote(check, locale) }],
    source: { kind: 'user' },
  }
}

const CLEAR_MIN_CHARS = 16
const CLEAR_STRONG_CHARS = 40

/**
 * 草稿是否"已经足够清晰"的启发式：太长/太短都不算，中等长度要求有句末标点且有子句分隔。
 * 只用于 runGuarded 放行"模型原样返回"的情形——清晰草稿原样返回是合法的，不算没补全。
 */
export function looksClearEnough(draft) {
  const s = String(draft).trim()
  if (s.length < CLEAR_MIN_CHARS) return false
  if (s.length >= CLEAR_STRONG_CHARS) return true
  // 中等长度：有句末标点且有子句分隔，视为说清了。
  if (/[。！？.!?；;]/.test(s) && /[，,、：:]/.test(s)) return true
  // 或者短句里已带具体可执行事实（色值/数字/ASCII 标识符），也算清晰。
  return /[#\d]/.test(s) || /[A-Za-z]{2,}/.test(s)
}

/**
 * 输出与草稿实质相同时的处置：草稿已足够清晰则视为合法的「原样返回」（`noChange`），
 * 否则判为没补全。抽成独立函数，避免把两条分支都塞进 runGuarded 抬高其复杂度。
 * @returns {object|undefined} 需要直接返回的结果；`undefined` 表示输出与草稿并不相同。
 */
function unchangedOutcome(draft, first) {
  if (first.text.trim() !== draft.trim()) return undefined
  if (looksClearEnough(draft)) {
    return {
      ok: true,
      text: draft.trim(),
      fidelity: 'skipped',
      noChange: true,
      usage: first.usage,
    }
  }
  return {
    ok: false,
    code: 'not_completed',
    error: '模型只是原样复述草稿，没有补全；草稿保持不变',
    usage: first.usage,
  }
}

/**
 * 对一个请求执行「调用 → 保真校验（失败纠正重试一次）」。
 * @returns 结果对象（含 text / fidelity / usage，或失败 code/error）。
 */
async function runGuarded(ctx, request, draft, styleId, options, signal) {
  const first = await callModel(ctx, request, signal)
  if (!first.ok) return first
  if (!options.fidelityGuard)
    return { ok: true, text: first.text, fidelity: 'skipped', usage: first.usage }
  // 防"原样复述"平凡过闸：输出与草稿实质相同即判为没补全（P1-4）；
  // 但草稿本身已足够清晰时，原样返回是合法的（不扩写），按成功处理（见 unchangedOutcome）。
  const unchanged = unchangedOutcome(draft, first)
  if (unchanged !== undefined) return unchanged
  const check = fidelityCheck(draft, first.text)
  if (check.ok) return { ok: true, text: first.text, fidelity: 'ok', usage: first.usage }

  // 一次性纠正重试：保真是闸门，不是无限改写循环。
  // P0-3：把"上一次成品"以 assistant 消息回填，纠正才有依据（否则模型看不到"上一次"）。
  const priorAssistant = {
    id: `prompt-wit-prev-${Date.now().toString(36)}`,
    role: 'assistant',
    content: [{ type: 'text', text: first.text }],
    source: {
      kind: 'model',
      ...(typeof request.provider === 'string' ? { provider: request.provider } : {}),
      ...(typeof request.model === 'string' ? { model: request.model } : {}),
    },
  }
  const retryRequest = {
    ...request,
    messages: [
      ...(Array.isArray(request.messages) ? request.messages : []),
      priorAssistant,
      correctionMessage(check, detectDraftLocale(draft)),
    ],
  }
  const retry = await callModel(ctx, retryRequest, signal)
  if (!retry.ok) return retry
  const retryCheck = fidelityCheck(draft, retry.text)
  if (!retryCheck.ok) {
    return {
      ok: false,
      code: 'fidelity_failed',
      error: '改写没有逐字保留原文事实，草稿保持不变',
      usage: retry.usage,
    }
  }
  return { ok: true, text: retry.text, fidelity: 'corrected', usage: retry.usage }
}

/** 当前会话的父 Agent（拿不到返回 undefined）。 */
function parentAgentOf(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  try {
    return ctx.get('agents')?.get?.(sessionId) ?? undefined
  } catch {
    return undefined
  }
}

/**
 * fork 子代理是否可用。返回 `{ subagents, provider }` 或 undefined。
 * 优先 `fork`（带父已完成轮次上下文），退化到 `spawn`（无父上下文）。
 */
function forkSubagentAvailable(ctx) {
  try {
    const subagents = ctx.get('subagents')
    if (!subagents || typeof subagents.startActivation !== 'function') return undefined
    for (const name of ['fork', 'spawn']) {
      if (subagents.getProvider?.(name) !== undefined) return { subagents, provider: name }
    }
    return undefined
  } catch {
    return undefined
  }
}

/** 从 SubagentResult.output（ContentBlock[]）拼出文本。 */
function textFromBlocks(blocks) {
  if (!Array.isArray(blocks)) return ''
  return blocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
}

/**
 * 收尾处理一个已结束的子会话。
 * 注意：DSH 的 `subagent/catalog` 是**纯追加日志，无删除/遗忘 API**。硬删子会话文件会让主会话
 * catalog 留下永久"unavailable"悬空登记（UI 报 subagent/not-found）。因此这里**绝不删文件**，
 * 只尝试 `workspaceRegistry.archiveSession` 把子会话归档（隐藏出活动列表、但仍可读，不缺登记）。
 * 失败一律吞掉——归档只是整理，不影响补全结果。
 */
async function retireChildSession(ctx, childId) {
  try {
    const registry = ctx.get('workspaceRegistry')
    if (typeof registry?.archiveSession === 'function' && childId !== undefined) {
      await registry.archiveSession(childId)
    }
  } catch {
    /* 归档失败就留着，绝不删文件（避免制造悬空 catalog 登记） */
  }
}

/**
 * 跑一个子代理并返回它的最终文本。子代理是真正的 agent 循环——工具会被自动执行，
 * 直到它产出最终 assistant 文本；结果只回传子自己的输出。
 */
async function runSubagent(
  ctx,
  subagents,
  providerName,
  parentAgent,
  instruction,
  signal,
  cleanup,
) {
  const started = await subagents.startActivation({
    provider: providerName,
    label: '妙思润色',
    prompt: [{ type: 'text', text: instruction }],
    parent: parentAgent,
    delivery: 'caller',
    signal,
  })
  try {
    const result = await started.result
    const stop = result?.stopReason
    if (stop !== undefined && stop !== 'completed') {
      return {
        ok: false,
        code: `subagent_${stop}`,
        error: result?.diagnostic || `子代理结束：${stop}`,
      }
    }
    const text = cleanResult(textFromBlocks(result?.output))
    if (text === '') return { ok: false, code: 'empty_result', error: '子代理没有返回文本' }
    return { ok: true, text }
  } finally {
    try {
      await started.dispose()
    } catch {
      /* 释放失败不影响结果 */
    }
    if (cleanup === true) await retireChildSession(ctx, started.childId)
  }
}

/**
 * 子代理路径：fork 子会话带父上下文 + 完整工具循环，把草稿改写为最终提示词；保真失败纠正重试一次。
 */
async function polishViaSubagent(ctx, fork, parentAgent, draft, styleId, signal, options) {
  const cleanup = options.retireChildSession !== false
  const instruction = buildInstruction(draft, styleId, { mode: 'subagent' })
  const first = await runSubagent(
    ctx,
    fork.subagents,
    fork.provider,
    parentAgent,
    instruction,
    signal,
    cleanup,
  )
  if (!first.ok) return first
  if (!options.fidelityGuard) return { ok: true, text: first.text, fidelity: 'skipped' }
  const check = fidelityCheck(draft, first.text)
  if (check.ok) return { ok: true, text: first.text, fidelity: 'ok' }
  const retry = await runSubagent(
    ctx,
    fork.subagents,
    fork.provider,
    parentAgent,
    `${instruction}\n\n${correctionNote(check, detectDraftLocale(draft))}`,
    signal,
    cleanup,
  )
  if (!retry.ok) return retry
  if (!fidelityCheck(draft, retry.text).ok) {
    return { ok: false, code: 'fidelity_failed', error: '改写没有逐字保留原文事实，草稿保持不变' }
  }
  return { ok: true, text: retry.text, fidelity: 'corrected' }
}

/**
 * 一次完整的补全。默认走「两步（理解→补全）」；实验性子代理仅在显式开启时；无会话时走独立调用基线。
 * @returns 结果对象，`ok: true` 时含 text / style / mode / fidelity / usage。
 */
async function polish(ctx, request, signal, options) {
  const draft = typeof request.text === 'string' ? request.text : ''
  if (draft.trim() === '') return { ok: false, code: 'empty_input', error: '草稿为空' }
  if (draft.length > options.maxInputChars) {
    return { ok: false, code: 'too_long', error: `草稿超过 ${options.maxInputChars} 字符上限` }
  }
  // P2-4：纯符号/无实质文字的草稿（如"?"）无从补全，直接给引导性错误。
  if (!/[\p{L}\p{N}]/u.test(draft)) {
    return {
      ok: false,
      code: 'draft_too_vague',
      error: '草稿里没有可补全的文字内容，请写清楚要做什么',
    }
  }
  const styleId = pickStyle(request.style)
  const session = sessionOf(ctx, request.sessionId)
  const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : undefined
  const displayProvider = header?.config?.provider
  const displayModel = header?.config?.model
  const decorate = (res, mode) => ({
    ...res,
    ...buildResultExtras(res),
    style: styleId,
    mode,
    provider: res.provider ?? displayProvider,
    model: res.model ?? displayModel,
  })

  // 实验路径（默认关闭）：fork 子代理（全权限、可查资料，但会自主行动——见 REQUIREMENTS 红线）。
  if (options.useSubagent === true) {
    const parentAgent = parentAgentOf(ctx, request.sessionId)
    const fork = parentAgent ? forkSubagentAvailable(ctx) : undefined
    if (parentAgent && fork) {
      try {
        return decorate(
          await polishViaSubagent(ctx, fork, parentAgent, draft, styleId, signal, options),
          `subagent-${fork.provider}`,
        )
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger?.warn?.(`prompt-wit: subagent path failed, falling back: ${message}`)
      }
    }
  }

  // 默认路径：有会话 → 两步（理解→补全，安全、用上上下文）；无会话 → 独立调用基线。
  // 客户端右键菜单可切到模式 B（一步）；默认（无 mode / 其它值）仍是两步。
  if (session !== undefined) {
    if (request.mode === 'one-step') {
      return decorate(
        await polishViaOneStep(ctx, session, request, draft, styleId, signal, options),
        'one-step',
      )
    }
    return decorate(
      await polishViaTwoStep(ctx, session, request, draft, styleId, signal, options),
      'two-step',
    )
  }
  const built = buildPolishRequest(ctx, session, request, draft, styleId, signal)
  if (built.error !== undefined) return built.error
  const result = await runGuarded(ctx, built.request, draft, styleId, options, signal)
  return decorate(result, built.mode)
}

/** 构造一个不缓存的 JSON WHATWG Response。 */
function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/** 校验超时毫秒数，越界或非法值回退默认，避免 AbortSignal.timeout 同步抛 ERR_OUT_OF_RANGE。 */
function normalizeTimeoutMs(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_TIMEOUT_MS
  const value = Math.trunc(raw)
  return value >= 1 && value <= MAX_TIMEOUT_MS ? value : DEFAULT_TIMEOUT_MS
}

/** 归一化插件配置。 */
function normalizeConfig(config) {
  const c = config && typeof config === 'object' ? config : {}
  return {
    maxInputChars: Number.isFinite(c.maxInputChars) ? c.maxInputChars : 20_000,
    timeoutMs: normalizeTimeoutMs(c.timeoutMs),
    fidelityGuard: c.fidelityGuard !== false,
    rateLimitPerMinute: Number.isFinite(c.rateLimitPerMinute) ? c.rateLimitPerMinute : 20,
    // 安全红线：全权限子代理默认关闭，必须显式 useSubagent:true 才走（且仍需先做只读降权改造）。
    useSubagent: c.useSubagent === true,
    // 子代理收尾：只归档、绝不删文件（删文件会留下悬空的 subagent/catalog 登记）。
    retireChildSession: c.retireChildSession !== false,
  }
}

/** 执行一次已校验通过的 polish 请求，统一管并发锁、超时与异常包装。 */
async function executePolishFetch({ ctx, body, requestSignal, options, inflight }) {
  const sid = typeof body.sessionId === 'string' ? body.sessionId : ''
  if (sid !== '' && inflight.has(sid)) {
    return jsonResponse(429, { ok: false, code: 'busy', error: '该会话已有一个补全在途，请稍候' })
  }
  if (sid !== '') inflight.add(sid)
  try {
    const timeout = AbortSignal.timeout(options.timeoutMs)
    const signal = requestSignal !== undefined ? AbortSignal.any([requestSignal, timeout]) : timeout
    return jsonResponse(200, await polish(ctx, body, signal, options))
  } catch (error) {
    return jsonResponse(500, {
      ok: false,
      code: 'internal',
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (sid !== '') inflight.delete(sid)
  }
}

/**
 * Host 半边：通过 `ctx.connection.fetch.register` 注册跨端鉴权路由（Web / Electron 桌面端通用）。
 * @param {object} ctx - 插件上下文。
 * @param {object} [config] - 可选配置（maxInputChars / timeoutMs / fidelityGuard / rateLimitPerMinute）。
 */
export function apply(ctx, config) {
  const options = normalizeConfig(config)
  const hits = []
  /** 同一会话同时只允许 1 个在途补全（P1-5：防止并发触发多个调用/多个子代理）。 */
  const inflight = new Set()
  const allowCall = () => {
    if (options.rateLimitPerMinute <= 0) return true
    const now = Date.now()
    while (hits.length > 0 && now - hits[0] > 60_000) hits.shift()
    if (hits.length >= options.rateLimitPerMinute) return false
    hits.push(now)
    return true
  }

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE_PATH,
        methods: ['POST'],
        requestBody: 'streaming',
        fetch: async (request) => {
          if (!allowCall()) {
            return jsonResponse(429, {
              ok: false,
              code: 'rate_limited',
              error: '调用太频繁，请稍后再试',
            })
          }
          const body = await readJsonRequest(request)
          if (body === undefined) {
            return jsonResponse(400, {
              ok: false,
              code: 'invalid_request',
              error: '需要 256 KiB 以内的 JSON 请求体',
            })
          }
          return executePolishFetch({
            ctx,
            body,
            requestSignal: request.signal,
            options,
            inflight,
          })
        },
      }),
    'prompt-wit: polish route',
  )
}
