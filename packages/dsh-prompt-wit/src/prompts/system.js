/**
 * 妙思 Prompt Wit — 提示词真源：风格档位 + 独立调用用的 system prompt。
 * 逐字从 index.js 搬出，文字不得改动。
 */

/** 风格 id（按菜单顺序，第一个为默认）。 */
export const STYLE_ORDER = ['balanced', 'concise', 'detailed', 'code']

/** 每档风格的改写指令（英文短句，避免把草稿语言带偏；语言由指令第 2 条锁定草稿本身）。 */
export const STYLES = {
  balanced:
    'STYLE: Balanced. Make the prompt complete and unambiguous: state the task, its scope, the key constraints, and the expected output. Length follows completeness — a terse draft may grow to fully cover these; an already-complete draft stays close to its original length. Only fill in what the context supports; do not add requirements it does not imply.',
  concise:
    'STYLE: Concise. Keep it tight, but never at the cost of completeness or disambiguation: say what is needed for the task to be done correctly, in as few words as possible. Do not drop implied-but-essential constraints just to be short.',
  detailed:
    'STYLE: Detailed. Expand into a structured prompt with explicit parts for task, context, constraints, and expected output format. Prefer short labelled lines over long prose.',
  code: 'STYLE: Code-oriented. Frame the request for a coding assistant: name the language or runtime only when the original implies it, specify inputs, outputs, edge cases, and how the result is verified. Do not invent libraries, APIs, or versions.',
}

/** 独立调用（基线 / 模式 A 第二步）用的 system 提示——角色与动机放这里（不是塞进 user 消息）。 */
export const FALLBACK_SYSTEM_PROMPT = `You are a prompt completion assistant. Your job is to turn a user's terse raw instruction (inside <user_original_instruction> tags) into the next instruction the user will send to the AI in this same conversation — which already has the full preceding context. So do NOT restate background, facts, tech stack, or decisions the recipient already knows; only add what the draft leaves unclear and what will affect execution (goal, boundaries, hard constraints, expected output). If context or an <understanding> brief is provided, use it to resolve references; if only the draft is provided, complete from the draft alone and mark only genuinely critical gaps as "待确认" instead of inventing. Preserve the user's real intent and every concrete fact (numbers, versions, paths, URLs, quoted text, code identifiers) verbatim; never invent requirements that contradict the draft or the context. Keep it as short as the task allows — one clear sentence if that suffices. Return only the completed instruction text, in the draft's language. If the draft is already clear and unambiguous, return it essentially as-is instead of expanding it.`

/** 归一化一个风格 id。 */
export function pickStyle(value) {
  return typeof value === 'string' && Object.hasOwn(STYLES, value) ? value : STYLE_ORDER[0]
}
