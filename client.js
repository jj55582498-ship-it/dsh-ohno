window.__ModuleLoader__.load({
  id: 'dsh-ohno',
  factory: () => {
    const PACKAGE_NAME = 'dsh-ohno'
    const SERVICE_NAME = 'dshOhno'

    const codec = (tag, parse) => ({
      mode: 'strict',
      typeSymbol: `dsh-ohno#${tag}`,
      create: () => ({ parse }),
    })
    const jsonResult = codec('Result', (value) => value)

    const DESCRIPTORS = Object.freeze([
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

    let container = null
    let countdownTimer = null
    const timers = new Map() // sessionId -> { sessionId, label, kind, blocked, awayUntil }

    function clearAllToasts() {
      if (countdownTimer) {
        clearInterval(countdownTimer)
        countdownTimer = null
      }
      timers.clear()
      if (container) {
        container.remove()
        container = null
      }
    }

    function ensureContainer() {
      if (container) return container
      container = document.createElement('div')
      container.dataset.dshOhnoTimers = 'true'
      container.style.cssText = [
        'position:fixed', 'top:88px', 'right:20px', 'z-index:2147483645',
        'display:flex', 'flex-direction:column', 'gap:6px', 'align-items:flex-end',
        'pointer-events:none',
      ].join(';')
      document.body.append(container)
      return container
    }

    function renderTimers() {
      const now = Date.now()
      for (const [sid, entry] of timers.entries()) {
        if (entry.awayUntil <= now) timers.delete(sid)
      }
      if (timers.size === 0) {
        clearAllToasts()
        return
      }
      const box = ensureContainer()
      const href = typeof window !== 'undefined' && window.location ? String(window.location.href || '') : ''
      box.textContent = ''

      for (const entry of timers.values()) {
        const rem = Math.max(1, Math.ceil((entry.awayUntil - now) / 1000))
        const m = Math.floor(rem / 60)
        const s = String(rem % 60).padStart(2, '0')
        const isCurrent = entry.sessionId && href.includes(entry.sessionId)

        const pill = document.createElement('div')
        pill.setAttribute('role', 'status')
        pill.style.cssText = [
          'padding:8px 13px', 'border-radius:12px',
          'background:rgba(30,27,36,0.94)', 'color:#fde68a',
          isCurrent ? 'border:1.5px solid rgba(251,191,36,0.9)' : 'border:1px solid rgba(251,191,36,0.38)',
          'box-shadow:0 10px 24px rgba(0,0,0,0.42)',
          'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
          'font-size:12.5px', 'font-weight:600', 'pointer-events:none',
        ].join(';')

        const tag = entry.label ? `[${entry.label}] ` : ''
        const currentHint = isCurrent ? '（当前窗口）' : ''
        if (entry.kind === 'toilet') {
          pill.textContent = entry.blocked
            ? `${tag}🚽 对方正在上厕所（还剩 ${m}:${s}）${currentHint}`
            : `${tag}🚽 老板准假！对方去上厕所了，请等 ${m}:${s}${currentHint}`
        } else {
          pill.textContent = entry.blocked
            ? `${tag}👖 对方去收拾卫生换裤子了（还剩 ${m}:${s}）${currentHint}`
            : `${tag}👖 没憋住！对方去收拾卫生换裤子了，请等 ${m}:${s}${currentHint}`
        }
        box.append(pill)
      }
    }

    function showAwayToast(ev) {
      const sid = ev.sessionId || '_default'
      if (ev.clear) {
        if (ev.sessionId) {
          timers.delete(sid)
          renderTimers()
        } else {
          clearAllToasts()
        }
        return
      }
      const remSec = Math.max(1, Number(ev.remainingSec ?? 180))
      const awayUntil = Number(ev.awayUntil) > Date.now() ? Number(ev.awayUntil) : Date.now() + remSec * 1000
      timers.set(sid, {
        sessionId: sid,
        label: ev.sessionLabel || (sid !== '_default' ? sid.slice(-6) : ''),
        kind: ev.kind || 'cleanup',
        blocked: !!ev.blocked,
        awayUntil,
      })
      renderTimers()
      if (!countdownTimer) {
        countdownTimer = setInterval(renderTimers, 1000)
      }
    }

    return {
      name: PACKAGE_NAME,
      inject: ['remote'],
      async apply(ctx) {
        const remote = ctx.get('remote')
        if (!remote) return
        try {
          await remote.$mount({ package: PACKAGE_NAME, descriptors: DESCRIPTORS })
        } catch {
          return
        }
        const api = ctx.get(`remote.${SERVICE_NAME}`)
        if (!api) return

        const controller = new AbortController()
        let disposed = false
        ctx.effect(() => () => {
          disposed = true
          controller.abort()
          clearAllToasts()
        })

        ;(async () => {
          while (!disposed) {
            try {
              const res = await api.poll(controller.signal)
              if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
                if (!disposed) await new Promise((r) => setTimeout(r, 800))
                continue
              }
              const ev = res && typeof res === 'object' && 'ok' in res ? res.value : res
              if (!ev) {
                if (!disposed) await new Promise((r) => setTimeout(r, 150))
                continue
              }
              showAwayToast(ev)
            } catch {
              if (!disposed) await new Promise((r) => setTimeout(r, 800))
            }
          }
        })()
      },
    }
  },
})
