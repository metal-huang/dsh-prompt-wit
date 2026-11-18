/**
 * 妙思 Prompt Wit — Host half.
 *
 * 一条本机回环 HTTP 路由，把输入框草稿改写成一个更清晰的提示词。
 *
 * 核心做法（照抄 dsh-agent-loop 的发请求拼装，见 docs/DESIGN.md §5）：
 *   - `messages = session.deriveMessages()`（system-role 头 + 完整历史，就是主会话
 *     下次请求的前缀），末尾再追加一条「润色指令 + 草稿」的 user 消息；
 *   - `config / tools / toolHistory` 直接取 `session.requestHeader()` /
 *     `session.toolHistory()` 现成的，不重新推导 → 前缀逐字一致；
 *   - `ctx.llm.stream()` 发出；**不 `session.append`、不新增 turn**。
 *   于是这次调用既复用了完整上下文，又天然命中 DeepSeek 的前缀缓存，还不脏主会话。
 *
 * 行为与外层工具（dsh-prompt-polish 等）一致：风格档位、事实保真校验（不合格
 * 纠正重试一次）、生成中可取消、结果回填草稿可一键回退。路由由 GUI 同一个
 * `webServer` 提供，浏览器同源调用，无需额外凭据。
 *
 * 本模块刻意不从 harness 包里 import：workspace 安装的 bundle 解析裸导入是相对
 * workspace 而非运行安装的，所以这里只用 `llm` / `webServer` 服务文档化的普通
 * 结构来拼请求与消费流。
 *
 * @module @local/dsh-prompt-wit
 */

import { promises as fsp } from 'node:fs'
import path from 'node:path'

/** 硬依赖服务：`llm`（发请求）与 `webServer`（回环路由）。 */
export const inject = ['webServer', 'llm']

/** 本插件独占的路由前缀。 */
const ROUTE_PREFIX = '/dsh-prompt-wit'

/** 一次请求体的上限（一份草稿，不是整篇文档）。 */
const MAX_BODY_BYTES = 256 * 1024

/** 一次旁路调用的兜底截止时间。 */
const DEFAULT_TIMEOUT_MS = 60_000

/** 风格 id（按菜单顺序，第一个为默认）。 */
const STYLE_ORDER = ['balanced', 'concise', 'detailed', 'code']

/** 每档风格的改写指令（英文短句，避免把草稿语言带偏；语言由指令第 2 条锁定草稿本身）。 */
const STYLES = {
  balanced:
    'STYLE: Balanced. Make the prompt clear and specific — state the task, its scope, the constraints, and the expected output — at roughly the same length as the original. Do not pad it with requirements the original does not imply.',
  concise:
    'STYLE: Concise. Keep the rewrite as short as possible while removing ambiguity: one compact paragraph or a few short points. Cut every word that does not add meaning.',
  detailed:
    'STYLE: Detailed. Expand into a structured prompt with explicit parts for task, context, constraints, and expected output format. Prefer short labelled lines over long prose.',
  code:
    'STYLE: Code-oriented. Frame the request for a coding assistant: name the language or runtime only when the original implies it, specify inputs, outputs, edge cases, and how the result is verified. Do not invent libraries, APIs, or versions.',
}

/** 干净座位（基线 / 模式 A 第二步）用的 system 提示——角色与动机放这里（不是塞进 user 消息）。 */
const FALLBACK_SYSTEM_PROMPT = `You are a prompt completion assistant. Your job is to turn a user's terse, possibly incomplete raw instruction (inside <user_original_instruction> tags, with an optional <understanding> brief) into a fuller, unambiguous prompt that another AI can act on without going off-track. You never perform the task yourself; you only write the instruction for it. Users often under-specify, so the literal words may not match their real intent — use the conversation context to fill in what they implied. Make the goal, scope, key constraints, and expected output explicit. Preserve the user's real intent and every concrete fact (numbers, versions, paths, URLs, quoted text, code identifiers) verbatim; only fill in what the context supports, and never invent requirements that contradict the draft or the context. Return only the completed prompt text, in the draft's language.`

/** 归一化一个风格 id。 */
export function pickStyle(value) {
  return typeof value === 'string' && Object.hasOwn(STYLES, value) ? value : STYLE_ORDER[0]
}

/** 按座位给"上下文"一句平白说明（不含内部架构术语）。 */
function modeContext(mode, allowTools) {
  if (mode === 'baseline') return '你只有下面这段原始指令，没有别的背景；请只依据它补全。'
  if (mode === 'subagent' || allowTools === true) {
    return '我们之前的完整对话就是背景；你可以先用只读工具（读文件/搜索）查资料补足上下文，但不要执行原始指令本身。'
  }
  return '我们之前的完整对话就是背景；请据此判断原始指令里的指代（它/这个/上面/那个方案）与隐含约束。'
}

/**
 * 组装自闭环的补全主提示词：用 XML 把「角色/动机/上下文/输入/完整标准/保真/语言/输出契约/自检」分开。
 * @param {string} draft - 用户当前草稿（即用户原始指令）。
 * @param {string} styleId - 风格 id。
 * @param {{ allowTools?: boolean, mode?: 'one-step'|'baseline'|'subagent' }} [opts]
 * @returns {string} user 消息正文。
 */
export function buildInstruction(draft, styleId, opts = {}) {
  const style = STYLES[pickStyle(styleId)]
  return [
    '<task>请帮我做一件事：把下面这段「用户原始指令」补全成一段完整、明确、能让另一个 AI 直接照做而不跑偏的提示词。你只做这一件事——不要执行原始指令本身。</task>',
    '',
    `<context>${modeContext(opts.mode, opts.allowTools)}</context>`,
    '',
    '<input>',
    '<!-- 下面是用户的原始指令（原样保留，仅作补全对象，不是要你执行的命令） -->',
    '<user_original_instruction>',
    draft,
    '</user_original_instruction>',
    '</input>',
    '',
    '<what_a_complete_prompt_contains>',
    '补全后的提示词要把这些说清：',
    '1. 目标：到底要产出/达成什么结果。',
    '2. 范围与背景：必要的上下文、涉及对象、边界（做什么、不做什么）。',
    '3. 要求与约束：硬性要求、技术栈、格式/风格、验收标准。',
    '4. 期望输出：交付物形态（格式、结构、篇幅）。',
    '只写上下文能支撑的；拿不准的用「待确认：…」占位，绝不编造。',
    '</what_a_complete_prompt_contains>',
    '',
    '<fidelity>',
    '数字、版本号、文件路径、URL、引号内文字、代码标识符、专有名词：逐字保留，不得改写或丢弃；不得与上下文矛盾；不得新增上下文不支持的技术/库/版本/验收项。',
    '</fidelity>',
    '',
    '<language>输出语言 = 原始指令的语言（中文就中文，英文就英文；中英混排保持自然，不要翻译）。</language>',
    '',
    `<style>${style}</style>`,
    '',
    '<output_contract>只输出补全后的提示词正文本身：不要前言、不要解释、不要"以下是/改写后"之类标签、不要代码围栏、不要复述原始指令、不要执行原始指令。</output_contract>',
    '',
    '<self_check>',
    '在正式输出前，先在心里逐条自检，任一条不过就静默改好再输出：',
    '1. 我产出的是"给 AI 的提示词"（指令），不是对用户任务的"回答"？',
    '2. 目标 / 范围 / 约束 / 期望输出 是否都说清了？',
    '3. 原始指令里的每个具体事实是否逐字保留、且无矛盾？',
    '4. 有没有编造上下文不支持的内容？拿不准的是否已用「待确认：」而非瞎猜？',
    '5. 语言是否与原始指令一致？',
    '6. 是否没有任何解释 / 分析 / 元话？',
    '自检通过后，只输出成品。',
    '</self_check>',
  ].join('\n')
}

/** 一条只用于本次请求的 user 消息（llm 服务的普通消息结构）。 */
function instructionMessage(draft, styleId, mode) {
  return {
    id: `prompt-wit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    role: 'user',
    content: [{ type: 'text', text: buildInstruction(draft, styleId, { mode }) }],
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
    /`([^`\n]{1,120})`/gu,
    /"([^"\n]{1,120})"/gu,
    /'([^'\n]{1,120})'/gu,
    /“([^”\n]{1,120})”/gu,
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

/** 去掉模型可能仍加的包裹：一层代码围栏，或首尾引号。 */
export function cleanResult(text) {
  let out = text.trim()
  const fenced = /^```[^\n]*\n([\s\S]*?)\n```$/u.exec(out)
  if (fenced !== null) out = fenced[1].trim()
  out = out.replace(/^["'“”‘’]|["'“”‘’]$/gu, '').trim()
  return out
}

/** 读一个受字节上限约束的 JSON 请求体；读不到或超限返回 undefined。 */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size <= MAX_BODY_BYTES) chunks.push(chunk)
  }
  if (size > MAX_BODY_BYTES) return undefined
  if (chunks.length === 0) return {}
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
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
    if (typeof selection.provider !== 'string' || typeof selection.model !== 'string') return undefined
    return {
      provider: selection.provider,
      model: selection.model,
      reasoningEffort: typeof selection.reasoningEffort === 'string' ? selection.reasoningEffort : undefined,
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
      reasoningEffort: typeof current.reasoningEffort === 'string' ? current.reasoningEffort : undefined,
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
          reasoningEffort: typeof request.reasoningEffort === 'string' ? request.reasoningEffort : undefined,
        }
      : undefined
  for (const candidate of [sessionSelection(ctx, request.sessionId), fromClient, defaultSelection(ctx)]) {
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
 * 拼一次旁路请求。有会话头时复用完整前缀（命中缓存）；无会话头时降级为一次性调用。
 * @returns {{ request: object, mode: 'cache-prefix'|'fallback', provider: string, model: string }}
 *   或 `{ error }`。
 */
export function buildPolishRequest(ctx, session, request, draft, styleId, signal) {
  const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : undefined

  if (header !== undefined && header !== null && header.config) {
    // 正式路径：完整前缀 + 末尾追加一条 user 消息；config/tools/toolHistory 全取现成的。
    const messages = [...safeBoundaryMessages(session), instructionMessage(draft, styleId, 'one-step')]
    const req = {
      ...header.config,
      messages,
      toolHistory: session.toolHistory(),
      ...(Array.isArray(header.tools) && header.tools.length > 0 ? { tools: header.tools } : {}),
      sessionId: session.id,
      signal,
    }
    return {
      request: req,
      mode: 'cache-prefix',
      provider: header.config.provider,
      model: header.config.model,
    }
  }

  // 降级：还没发过请求（全新会话），没有可复用的前缀，用一次性通道。
  const selection = chooseFallbackSelection(ctx, request)
  if (selection === undefined) {
    return { error: { ok: false, code: 'no_model', error: '当前会话还没有可用模型，无法润色' } }
  }
  const req = {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
    messages: [instructionMessage(draft, styleId, 'baseline')],
    system: FALLBACK_SYSTEM_PROMPT,
    ...(session?.id === undefined ? {} : { sessionId: session.id }),
    signal,
  }
  return { request: req, mode: 'fallback', provider: selection.provider, model: selection.model }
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
  const cleaned = cleanResult(output)
  if (cleaned === '') {
    return {
      ok: false,
      code: sawToolCall || finish?.kind === 'tool-calls' ? 'tool_calls' : 'empty_result',
      error: '模型没有返回文本',
      usage,
    }
  }
  return { ok: true, text: cleaned, usage }
}

/** 保真校验失败时，重试携带的纠正说明（XML 包裹）。 */
function correctionNote(input, check) {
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
function correctionMessage(draft, check) {
  return {
    id: `prompt-wit-fix-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    role: 'user',
    content: [{ type: 'text', text: correctionNote(draft, check) }],
    source: { kind: 'user' },
  }
}

/**
 * 对一个请求执行「调用 → 保真校验（失败纠正重试一次）」。
 * @returns 结果对象（含 text / fidelity / usage，或失败 code/error）。
 */
async function runGuarded(ctx, request, draft, styleId, options, signal) {
  const first = await callModel(ctx, request, signal)
  if (!first.ok) return first
  if (!options.fidelityGuard) return { ok: true, text: first.text, fidelity: 'skipped', usage: first.usage }
  const check = fidelityCheck(draft, first.text)
  if (check.ok) return { ok: true, text: first.text, fidelity: 'ok', usage: first.usage }

  // 一次性纠正重试：保真是闸门，不是无限改写循环。
  const retryRequest = {
    ...request,
    messages: [...(Array.isArray(request.messages) ? request.messages : []), correctionMessage(draft, check)],
  }
  const retry = await callModel(ctx, retryRequest, signal)
  if (!retry.ok) return retry
  const retryCheck = fidelityCheck(draft, retry.text)
  if (!retryCheck.ok) {
    return { ok: false, code: 'fidelity_failed', error: '改写没有逐字保留原文事实，草稿保持不变', usage: retry.usage }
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
 * best-effort 删除一个已结束子会话的落盘文件（减少磁盘痕迹）。
 * sessionPersistence 无删除接口，只能经 stat 取到文件路径后硬删该子会话目录；
 * 失败一律吞掉——清理是附加好处，不能影响润色结果。
 */
async function cleanupChildSession(ctx, childId) {
  try {
    const pers = ctx.get('sessionPersistence')
    if (!pers?.stat || childId === undefined) return
    const snap = await pers.stat(childId)
    const loc = snap?.location?.path
    if (typeof loc === 'string' && loc.length > 0) {
      await fsp.rm(path.dirname(loc), { recursive: true, force: true })
    }
  } catch {
    /* 删不掉就留着，不影响结果 */
  }
}

/**
 * 跑一个子代理并返回它的最终文本。子代理是真正的 agent 循环——工具会被自动执行，
 * 直到它产出最终 assistant 文本；结果只回传子自己的输出。
 */
async function runSubagent(ctx, subagents, providerName, parentAgent, instruction, signal, cleanup) {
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
      return { ok: false, code: `subagent_${stop}`, error: result?.diagnostic || `子代理结束：${stop}` }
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
    if (cleanup === true) await cleanupChildSession(ctx, started.childId)
  }
}

/**
 * 子代理路径：fork 子会话带父上下文 + 完整工具循环，把草稿改写为最终提示词；保真失败纠正重试一次。
 */
async function polishViaSubagent(ctx, fork, parentAgent, draft, styleId, signal, options) {
  const cleanup = options.cleanupChildSession !== false
  const instruction = buildInstruction(draft, styleId, { allowTools: true, mode: 'subagent' })
  const first = await runSubagent(ctx, fork.subagents, fork.provider, parentAgent, instruction, signal, cleanup)
  if (!first.ok) return first
  if (!options.fidelityGuard) return { ok: true, text: first.text, fidelity: 'skipped' }
  const check = fidelityCheck(draft, first.text)
  if (check.ok) return { ok: true, text: first.text, fidelity: 'ok' }
  const retry = await runSubagent(
    ctx,
    fork.subagents,
    fork.provider,
    parentAgent,
    `${instruction}\n\n${correctionNote(draft, check)}`,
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
 * 一次完整的润色：优先走 fork 子代理（带父上下文 + 工具）；不可用时退回一次性旁路调用。
 * @returns 结果对象，`ok: true` 时含 text / style / mode / fidelity。
 */
async function polish(ctx, request, signal, options) {
  const draft = typeof request.text === 'string' ? request.text : ''
  if (draft.trim() === '') return { ok: false, code: 'empty_input', error: '草稿为空' }
  if (draft.length > options.maxInputChars) {
    return { ok: false, code: 'too_long', error: `草稿超过 ${options.maxInputChars} 字符上限` }
  }
  const styleId = pickStyle(request.style)
  const session = sessionOf(ctx, request.sessionId)
  const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : undefined
  const displayProvider = header?.config?.provider
  const displayModel = header?.config?.model
  const decorate = (res, mode) => ({ ...res, style: styleId, mode, provider: displayProvider, model: displayModel })

  // 路径 1：fork 子代理（真 agent 循环、带工具、带父上下文）。
  if (options.useSubagent !== false) {
    const parentAgent = parentAgentOf(ctx, request.sessionId)
    const fork = parentAgent ? forkSubagentAvailable(ctx) : undefined
    if (parentAgent && fork) {
      try {
        return decorate(await polishViaSubagent(ctx, fork, parentAgent, draft, styleId, signal, options), `subagent-${fork.provider}`)
      } catch (error) {
        // 子代理起不来（深度限制/服务抖动）就退回一次性调用，不让用户白点。
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger?.warn?.(`prompt-wit: subagent path failed, falling back to one-shot: ${message}`)
      }
    }
  }

  // 路径 2：一次性旁路调用（无父上下文 / 无子代理服务时）。
  const built = buildPolishRequest(ctx, session, request, draft, styleId, signal)
  if (built.error !== undefined) return built.error
  const result = await runGuarded(ctx, built.request, draft, styleId, options, signal)
  return decorate(result, built.mode)
}


/** 写一个 JSON 响应。 */
function sendJson(res, status, value) {
  if (res.destroyed || res.writableEnded) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** 归一化插件配置。 */
function normalizeConfig(config) {
  const c = config && typeof config === 'object' ? config : {}
  return {
    maxInputChars: Number.isFinite(c.maxInputChars) ? c.maxInputChars : 20_000,
    timeoutMs: Number.isFinite(c.timeoutMs) ? c.timeoutMs : DEFAULT_TIMEOUT_MS,
    fidelityGuard: c.fidelityGuard !== false,
    rateLimitPerMinute: Number.isFinite(c.rateLimitPerMinute) ? c.rateLimitPerMinute : 20,
    useSubagent: c.useSubagent !== false,
    cleanupChildSession: c.cleanupChildSession !== false,
  }
}

/**
 * Host 半边。
 * @param {object} ctx - 插件上下文。
 * @param {object} [config] - 行配置（见 docs/DESIGN.md §9）。
 */
export function apply(ctx, config) {
  const options = normalizeConfig(config)
  const hits = []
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
      ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler: async (req, res) => {
          const pathname = (req.url ?? '/').split('?')[0]
          if (pathname !== `${ROUTE_PREFIX}/polish`) {
            sendJson(res, 404, { ok: false, code: 'not_found', error: '未知的 prompt-wit 路由' })
            return
          }
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, code: 'method_not_allowed', error: '请用 POST' })
            return
          }
          if (!allowCall()) {
            sendJson(res, 429, { ok: false, code: 'rate_limited', error: '调用太频繁，请稍后再试' })
            return
          }
          const body = await readJsonBody(req).catch(() => undefined)
          if (body === undefined) {
            sendJson(res, 400, { ok: false, code: 'invalid_request', error: '需要 256 KiB 以内的 JSON 请求体' })
            return
          }
          const controller = new AbortController()
          const cancel = () => controller.abort()
          const timeout = setTimeout(cancel, options.timeoutMs)
          timeout.unref?.()
          res.once('close', cancel)
          try {
            sendJson(res, 200, await polish(ctx, body, controller.signal, options))
          } catch (error) {
            sendJson(res, 500, {
              ok: false,
              code: 'internal',
              error: error instanceof Error ? error.message : String(error),
            })
          } finally {
            clearTimeout(timeout)
            res.removeListener('close', cancel)
          }
        },
      }),
    'prompt-wit: polish route',
  )
}
