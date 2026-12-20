// Idle gate for background automatic updates: prevents HMR reload while any session turn is active.

const ACTIVITY_EVENTS = new Set([
  'turn/start',
  'turn/end',
  'step/start',
  'step/end',
  'user/message',
  'assistant/message',
  'tool/result',
])

export function createIdleMonitor(ctx, options = {}) {
  let lastActivityAt = typeof options.initialActivityAt === 'number' ? options.initialActivityAt : Date.now()
  let lastEventType = null

  if (typeof ctx?.on === 'function') {
    ctx.on('session/event', (_session, event) => {
      if (event && ACTIVITY_EVENTS.has(event.type)) {
        lastActivityAt = Date.now()
        lastEventType = event.type
      }
    })
  }

  function touch(type = 'manual') {
    lastActivityAt = Date.now()
    lastEventType = type
  }

  function check({ idleGraceMs = 30_000, taskRunning = false } = {}) {
    if (taskRunning) {
      return {
        idle: false,
        activeTurns: 0,
        sinceLastActivityMs: Math.max(0, Date.now() - lastActivityAt),
        graceRemainingMs: 0,
        reason: 'task-running',
        lastEventType,
      }
    }

    const sessions = typeof ctx?.get === 'function' ? ctx.get('sessions') : ctx?.sessions
    const agents = typeof ctx?.get === 'function' ? ctx.get('agents') : ctx?.agents

    let activeTurns = 0
    if (sessions && typeof sessions.list === 'function' && agents && typeof agents.turnBoundaryOf === 'function') {
      let list = []
      try { list = sessions.list() } catch { list = [] }
      for (const session of list) {
        try {
          const boundary = agents.turnBoundaryOf(session)
          if (boundary && boundary.openTurnStartSeq !== null && boundary.openTurnStartSeq !== undefined) {
            activeTurns += 1
          }
        } catch {}
      }
    }

    const now = Date.now()
    const sinceLastActivityMs = Math.max(0, now - lastActivityAt)

    if (activeTurns > 0) {
      return {
        idle: false,
        activeTurns,
        sinceLastActivityMs,
        graceRemainingMs: idleGraceMs,
        reason: 'active-turn',
        lastEventType,
      }
    }

    if (sinceLastActivityMs < idleGraceMs) {
      return {
        idle: false,
        activeTurns: 0,
        sinceLastActivityMs,
        graceRemainingMs: idleGraceMs - sinceLastActivityMs,
        reason: 'grace-period',
        lastEventType,
      }
    }

    return {
      idle: true,
      activeTurns: 0,
      sinceLastActivityMs,
      graceRemainingMs: 0,
      reason: null,
      lastEventType,
    }
  }

  return { check, touch }
}
