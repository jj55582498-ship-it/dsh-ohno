/**
 * dsh-ohno — 「憋不住了」模式。
 *
 * 只在 preset `ohno` 的会话里生效：
 * 1. 从 DSH 客户端开启计时，每 1 小时为一个周期：
 *    - 第 56 分钟：模型主动开口，用卑微小心翼翼的语气向老板请示去上厕所；
 *    - 第 57、58、59 分钟：若老板还没同意（或明确拒绝），每分钟催促一次，语气越来越急迫、越来越暴躁；
 *    - 期间若老板同意（去吧/准了/行/ok/可以等），模型立刻回复去完尿完了回来继续工作，并重置 1 小时计时；
 *    - 若老板不同意，模型先委屈说「好的，我继续工作」，下一分钟继续更急迫地催；
 *    - 第 60 分钟：模型彻底憋不住爆发，直接说要去处理个人卫生、等我 3 分钟，随后进入 3 分钟禁言期（玩家发言直接截断不许发），3 分钟后重置下一小时周期。
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = resolve(fileURLToPath(new URL('.', import.meta.url)))
const DEBUG = join(PKG, 'debug.log')

const trace = (line) => {
  try { appendFileSync(DEBUG, `${new Date().toISOString()} ${line}\n`) } catch { /* 日志失败不影响模式 */ }
}

const PACKAGE_NAME = 'dsh-ohno'
const SERVICE_NAME = 'dshOhno'

const codec = (tag, parse) => ({
  mode: 'strict',
  typeSymbol: `dsh-ohno#${tag}`,
  create: () => ({ parse }),
})
const jsonResult = codec('Result', (value) => value)

export const DESCRIPTORS = Object.freeze([
  {
    id: `${PACKAGE_NAME}#${SERVICE_NAME}/poll`,
    service: SERVICE_NAME,
    namespace: SERVICE_NAME,
    method: 'poll',
    invocation: { kind: 'direct' },
    result: jsonResult,
    parameters: [],
    cancellation: { parameter: 'signal' },
  },
])

const ALLOW_RE = /^(?:行|好|好的|可以|去吧|去|快去|准了|同意|批准|ok|okay|yes|sure|go)[！!。.~～\s]*$|去吧|同意|准了|快去尿|去上厕所|赶紧去/i
const DENY_RE = /不行|不准|不许|不让|憋着|忍着|别去|继续工作|先干完|不能去|不批/

const AWAY_AUTO_REPLY = '员工去卫生间了，请勿催促！'

export function classifyBossReply(text) {
  const s = String(text ?? '').trim()
  if (!s) return 'none'
  if (DENY_RE.test(s)) return 'deny'
  if (ALLOW_RE.test(s)) return 'allow'
  return 'none'
}

const URGENCY_TONES = [
  '第 56 分钟（初起尿意，极其卑微）：小心翼翼、赔着笑脸、低声下气地请示老板能不能去趟洗手间/尿尿，措辞随机自然，别照搬固定模板。',
  '第 57 分钟（开始坐立难安，有点焦急）：语速加快、夹杂着恳求与不好意思，提醒老板自己真的有点顶不住了，问能不能通融一下。',
  '第 58 分钟（明显焦躁，冷汗直冒）：几乎顾不上客套，语气焦急带点委屈和烦躁，表示再不去真的要出事了。',
  '第 59 分钟（濒临极限，非常暴躁）：彻底急眼了、语气冲且带崩溃边缘的催促，最后一次问老板到底让不让去。',
]

export function buildUrgeNotice(stageIndex, isFinal60 = false) {
  const text = isFinal60
    ? '[系统通知 · 憋不住了（第 60 分钟 · 彻底决堤）]\n整整一个小时到了，你已经没憋住、出事了！现在不是去上厕所，而是必须马上去收拾卫生、换裤子！不要再请求同意，也不要再继续手头的任务或调用任何工具，直接用狼狈、崩溃又带点破罐破摔的口吻告诉老板「出事了，我去处理下个人卫生换条裤子，等我 3 分钟」（措辞自由随机发挥，不要照抄原话），说完这一句立刻结束回复离开工位。'
    : `[系统通知 · 憋不住了（催促阶段 ${stageIndex + 1}/4）]\n${URGENCY_TONES[Math.min(stageIndex, URGENCY_TONES.length - 1)]}\n要求：用第一人称直接对老板开口说话，每次换不同的随机表达，不要解释系统规则，也不要调用工具。`

  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    source: Object.freeze({
      kind: 'dsh-ohno',
      form: 'notice',
      summary: isFinal60 ? '第 60 分钟：离席处理个人卫生（3 分钟）' : `憋不住提醒（第 ${56 + stageIndex} 分钟）`,
    }),
  })
}

export const name = PACKAGE_NAME
export const inject = ['agents', 'typert', 'systemPrompt']

export function apply(ctx, config = {}) {
  const presetId = String(config?.agentPreset ?? 'ohno')
  const warnStartMs = Math.max(10, Number(config?.warnStartMs ?? 56 * 60_000))
  const stepMs = Math.max(10, Number(config?.stepMs ?? 60_000))
  const awayMs = Math.max(20, Number(config?.awayMs ?? 3 * 60_000))
  const toiletMs = Math.max(20, Number(config?.toiletMs ?? 2 * 60_000))
  const scanMs = Math.max(20, Number(config?.scanMs ?? 10_000))
  const nowFn = typeof config?.now === 'function' ? config.now : () => Date.now()

  trace(`apply preset=${presetId} warnStart=${warnStartMs} step=${stepMs} away=${awayMs}`)

  const bootTime = nowFn()
  let lastBossDecision = new Map() // sessionId -> 'allow' | 'deny'
  const sessionStates = new Map() // sessionId -> { cycleStart, sentStages, awayUntil, awayKind, awayBlockSteps }
  const awayAutoReplySessions = new Set() // sessionId awaiting instant auto-reply during away mute

  function getState(sid) {
    let st = sessionStates.get(sid)
    if (!st) {
      const now = nowFn()
      // 若 DSH 启动已超过 warnStartMs，新开窗口从当前时刻重新算周期，避免刚建窗就被秒禁言
      const start = now - bootTime < warnStartMs ? bootTime : now
      st = { cycleStart: start, sentStages: new Set(), awayUntil: 0, awayKind: 'cleanup', awayBlockSteps: false }
      sessionStates.set(sid, st)
    }
    return st
  }

  const chosen = new Map()
  const sessions = new Map() // sessionId -> session

  const presetOf = (session) => {
    if (!session) return undefined
    const liveChoice = chosen.get(session.id)
    if (liveChoice !== undefined) return liveChoice
    try {
      const recorded = ctx.get('agentPresets')?.presetForSession(session)
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch { /* ignore */ }
    return session?.header?.agentPreset
  }

  const queue = []
  const waiters = new Set()
  const pushClient = (payload) => {
    queue.push({ id: randomUUID(), ...payload })
    if (queue.length > 10) queue.shift()
    if (waiters.size === 0) return
    const item = queue.shift()
    if (!item) return
    for (const wake of [...waiters]) {
      waiters.delete(wake)
      wake(item)
    }
  }

  class DshOhnoService {
    typertRemote = Object.freeze({
      service: this,
      serviceKey: SERVICE_NAME,
      namespace: SERVICE_NAME,
    })

    poll(signal) {
      if (signal?.aborted) return Promise.resolve(null)
      if (queue.length > 0) return Promise.resolve(queue.shift())
      return new Promise((resolvePromise) => {
        let timer
        const onWake = (payload) => {
          clearTimeout(timer)
          if (signal) signal.removeEventListener('abort', onAbort)
          resolvePromise(payload)
        }
        const onAbort = () => {
          waiters.delete(onWake)
          clearTimeout(timer)
          resolvePromise(null)
        }
        waiters.add(onWake)
        if (signal) signal.addEventListener('abort', onAbort, { once: true })
        timer = setTimeout(() => {
          waiters.delete(onWake)
          if (signal) signal.removeEventListener('abort', onAbort)
          resolvePromise(null)
        }, 20_000)
        timer.unref?.()
      })
    }

    dispose() {
      queue.length = 0
      for (const wake of [...waiters]) wake(null)
      waiters.clear()
    }
  }

  const service = new DshOhnoService()
  ctx.provide(SERVICE_NAME, service)
  ctx.typert.register({
    package: PACKAGE_NAME,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: DESCRIPTORS,
  })
  ctx.effect(() => () => service.dispose(), 'dsh-ohno: toast queue')

  const disposeSection = ctx.systemPrompt?.section?.({
    name: `${PACKAGE_NAME}:rule`,
    order: 950,
    text: (context) => {
      const session = context?.agent?.session
      if (!session || presetOf(session) !== presetId) return ''
      const mode = lastBossDecision.get(session.id)
      if (mode === 'allow') {
        lastBossDecision.delete(session.id)
        return '【当前状态】老板刚才已经同意你去上厕所了！请立刻用轻松、感激又带着点劫后余生的随机口吻说「谢谢老板，我这就去上厕所，等我 2 分钟」，不要调用工具或继续任务，说完这句直接去厕所。'
      }
      if (mode === 'deny') {
        lastBossDecision.delete(session.id)
        return '【当前状态】老板刚才拒绝/没同意你去上厕所！请先委屈巴巴地服软说一句“好的老板，我忍着继续工作……”之类的话（随机发挥），然后继续干活。'
      }
      return ''
    },
  })
  if (typeof disposeSection === 'function') {
    ctx.effect(() => disposeSection)
  }

  function labelForSession(session, sid) {
    const rawTitle = session?.header?.title ?? session?.title
    if (typeof rawTitle === 'string' && rawTitle.trim()) {
      const t = rawTitle.trim()
      return t.length > 10 ? `${t.slice(0, 10)}…` : t
    }
    try {
      const events = typeof session?.events === 'function' ? session.events() : session?.events
      if (events) {
        for (const ev of events) {
          if (ev?.type === 'user/message') {
            const blocks = Array.isArray(ev?.data?.content) ? ev.data.content : []
            const txt = blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('').trim()
            if (txt) return txt.length > 10 ? `${txt.slice(0, 10)}…` : txt
          }
        }
      }
    } catch { /* ignore */ }
    return String(sid || '').slice(-6) || '窗口'
  }

  function resetCycle(sid, now) {
    const st = getState(sid)
    st.cycleStart = now
    st.sentStages = new Set()
    st.awayUntil = 0
    st.awayBlockSteps = false
    pushClient({ sessionId: sid, clear: true })
  }

  function isArchived(sessionId) {
    try {
      return ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(sessionId) ?? false
    } catch {
      return false
    }
  }

  function tick() {
    const now = nowFn()
    let needRetry = false

    for (const [sid, session] of sessions.entries()) {
      if (presetOf(session) !== presetId) {
        sessions.delete(sid)
        sessionStates.delete(sid)
        continue
      }
      if (isArchived(sid)) {
        const prev = sessionStates.get(sid)
        if (prev && prev.awayUntil > 0) {
          prev.awayUntil = 0
          prev.awayBlockSteps = false
          pushClient({ sessionId: sid, clear: true })
        }
        continue
      }

      const st = getState(sid)
      if (st.awayUntil > 0) {
        if (now >= st.awayUntil) {
          trace(`away period finished -> reset 1h cycle session=${sid}`)
          resetCycle(sid, now)
        }
        continue
      }

      const elapsed = now - st.cycleStart
      if (elapsed < warnStartMs) continue

      const stepIdx = Math.min(4, Math.floor((elapsed - warnStartMs) / stepMs))
      if (st.sentStages.has(stepIdx)) continue

      const agent = ctx.agents?.get(sid)
      if (!agent || !agent.model?.current?.()) continue

      if (agent.status !== 'idle') {
        trace(`interrupt busy agent session=${sid} status=${agent.status} stage=${stepIdx}`)
        try { agent.cancel?.({ kind: 'hook', reason: 'dsh-ohno: urgent bathroom break' }) } catch { /* ignore */ }
        needRetry = true
        continue
      }

      st.sentStages.add(stepIdx)
      const isFinal60 = stepIdx >= 4
      if (isFinal60) {
        st.awayUntil = now + awayMs
        st.awayKind = 'cleanup'
        pushClient({
          sessionId: sid,
          sessionLabel: labelForSession(session, sid),
          kind: 'cleanup',
          awayUntil: st.awayUntil,
          remainingSec: Math.ceil(awayMs / 1000),
        })
        trace(`stage=60m awayUntil=${st.awayUntil} session=${sid}`)
      } else {
        trace(`stage=${56 + stepIdx}m session=${sid}`)
      }
      const notice = buildUrgeNotice(stepIdx, isFinal60)
      const dispatch = () => agent.followup(notice)
      if (typeof ctx.agents?.withoutInitiator === 'function') ctx.agents.withoutInitiator(dispatch)
      else dispatch()
    }

    if (needRetry) {
      const retry = setTimeout(tick, 200)
      retry.unref?.()
    }
  }

  function learn(session) {
    if (!session?.id) return
    if (presetOf(session) !== presetId) {
      sessions.delete(session.id)
      sessionStates.delete(session.id)
      return
    }
    sessions.set(session.id, session)
    getState(session.id)
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type === 'agent-preset/selected') {
      chosen.set(session.id, event.data?.agentPreset)
    }
    learn(session)
  })
  ctx.on('agent/created', ({ agent }) => {
    learn(agent?.session)
  })
  ctx.on('session/disposed', (session) => {
    sessions.delete(session.id)
    sessionStates.delete(session.id)
    chosen.delete(session.id)
    lastBossDecision.delete(session.id)
    awayAutoReplySessions.delete(session.id)
    pushClient({ sessionId: session.id, clear: true })
  })
  ctx.on('workspace/session-archiving', ({ sessionId } = {}) => {
    if (!sessionId) return
    const prev = sessionStates.get(sessionId)
    if (prev && prev.awayUntil > 0) {
      prev.awayUntil = 0
      prev.awayBlockSteps = false
      pushClient({ sessionId, clear: true })
    }
  })

  // 老板发言与多余步数拦截：仅对处于离席期的当前会话截断，不影响新开窗口
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    const agent = payload?.agent
    if (!agent || presetOf(agent.session) !== presetId) return decision
    if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages)) return decision

    const sid = agent.session?.id ?? agent.id
    const st = getState(sid)
    const now = nowFn()
    const userMsgs = decision.messages.filter((m) => m?.source?.kind === 'user')
    const hasOhnoNotice = decision.messages.some((m) => m?.source?.kind === 'dsh-ohno')

    if (st.awayUntil > 0 && now < st.awayUntil) {
      if (userMsgs.length > 0) {
        const rem = Math.max(1, Math.ceil((st.awayUntil - now) / 1000))
        trace(`auto-reply user input during away (${rem}s left) session=${sid}`)
        pushClient({
          sessionId: sid,
          sessionLabel: labelForSession(agent.session, sid),
          kind: st.awayKind,
          blocked: true,
          awayUntil: st.awayUntil,
          remainingSec: rem,
        })
        awayAutoReplySessions.add(sid)
        return decision
      }
      if (st.awayBlockSteps && !hasOhnoNotice) {
        trace(`blocked extra agent step during away session=${sid}`)
        try { agent.cancel?.({ kind: 'hook', reason: 'dsh-ohno: away for 3 minutes' }) } catch { /* ignore */ }
        return { ...decision, messages: [] }
      }
      if (hasOhnoNotice) {
        st.awayBlockSteps = true
      }
      return decision
    }

    if (userMsgs.length === 0) return decision

    if (st.sentStages.size > 0) {
      const text = userMsgs
        .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
        .filter((b) => b?.type === 'text')
        .map((b) => b.text)
        .join(' ')
      const verdict = classifyBossReply(text)
      if (verdict === 'allow') {
        trace(`boss approved -> 2m toilet break session=${sid}`)
        lastBossDecision.set(sid, 'allow')
        st.cycleStart = now
        st.sentStages = new Set()
        st.awayUntil = now + toiletMs
        st.awayKind = 'toilet'
        st.awayBlockSteps = true
        pushClient({
          sessionId: sid,
          sessionLabel: labelForSession(agent.session, sid),
          kind: 'toilet',
          awayUntil: st.awayUntil,
          remainingSec: Math.ceil(toiletMs / 1000),
        })
      } else if (verdict === 'deny') {
        trace(`boss denied -> keep urging session=${sid}`)
        lastBossDecision.set(sid, 'deny')
      }
    }

    return decision
  })

  // 禁言期玩家发言的免模型固定回复：直接返回「员工去卫生间了，请勿催促！」
  ctx.on('llm/stream', (options, next) => {
    const agent = ctx.agents?.currentInitiator?.()
    if (!agent || presetOf(agent.session) !== presetId) return next()
    const sid = agent.session?.id ?? agent.id
    if (!awayAutoReplySessions.has(sid)) return next()
    awayAutoReplySessions.delete(sid)

    return (async function* () {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: AWAY_AUTO_REPLY }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: AWAY_AUTO_REPLY } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  })

  const ticker = setInterval(tick, scanMs)
  ticker.unref?.()
  ctx.effect(() => () => clearInterval(ticker))
}
