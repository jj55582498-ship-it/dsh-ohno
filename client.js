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

    let toast = null
    let countdownTimer = null

    function clearToast() {
      if (countdownTimer) {
        clearInterval(countdownTimer)
        countdownTimer = null
      }
      if (toast) {
        toast.remove()
        toast = null
      }
    }

    function showAwayToast(ev) {
      if (ev.clear) {
        clearToast()
        return
      }
      let rem = Math.max(1, Number(ev.remainingSec ?? 180))
      if (!toast) {
        toast = document.createElement('div')
        toast.setAttribute('role', 'status')
        toast.style.cssText = [
          'position:fixed', 'top:88px', 'right:20px', 'z-index:2147483645',
          'padding:9px 14px', 'border-radius:12px',
          'background:rgba(30,27,36,0.94)', 'color:#fde68a',
          'border:1px solid rgba(251,191,36,0.45)',
          'box-shadow:0 12px 30px rgba(0,0,0,0.45)',
          'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
          'font-size:12.5px', 'font-weight:600', 'pointer-events:none',
        ].join(';')
        document.body.append(toast)
      }
      const render = () => {
        if (!toast) return
        const m = Math.floor(rem / 60)
        const s = String(rem % 60).padStart(2, '0')
        if (ev.kind === 'toilet') {
          toast.textContent = ev.blocked
            ? `🚽 对方正在上厕所（还剩 ${m}:${s}），暂不允许发言`
            : `🚽 老板准假！对方去上厕所了，请等 ${m}:${s}（期间禁止发言）`
        } else {
          toast.textContent = ev.blocked
            ? `👖 对方没憋住去收拾卫生换裤子了（还剩 ${m}:${s}），暂不允许发言`
            : `👖 没憋住！对方去收拾卫生换裤子了，请等 ${m}:${s}（期间禁止发言）`
        }
      }
      render()
      if (countdownTimer) clearInterval(countdownTimer)
      countdownTimer = setInterval(() => {
        rem -= 1
        if (rem <= 0) {
          clearToast()
          return
        }
        render()
      }, 1000)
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
          clearToast()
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
