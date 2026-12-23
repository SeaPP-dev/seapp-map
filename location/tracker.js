// Based on 68bda12 public/app.js. Keep the newest real fix while a write is in flight.
const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 }
const retryAfter = 10000

export function tracker(geo, write, onFix, onError, clock = performance) {
  let watch, pending, timer, running, retryTimer, controller
  let next = 0, latest = -Infinity, measuring = false

  function pump() {
    if (!controller || running || !pending) return
    clearTimeout(timer)
    const wait = next - clock.now()
    if (wait > 0) {
      timer = setTimeout(pump, Math.ceil(wait))
      return
    }
    const fix = pending
    pending = null
    next = clock.now() + 5000
    const { signal } = controller
    running = write(fix, signal).catch(onError).finally(() => { running = null; pump() })
  }

  function accept(p) {
    const { latitude: lat, longitude: lng, accuracy: accuracy_m } = p.coords
    if (![lat, lng, accuracy_m, p.timestamp].every(Number.isFinite) ||
        Math.abs(lat) > 90 || Math.abs(lng) > 180 || accuracy_m < 0 ||
        Math.abs(Date.now() - p.timestamp) > 15000) {
      onError(new Error('測位値または取得時刻が無効です'))
      return
    }
    if (p.timestamp <= latest) return
    latest = p.timestamp
    pending = { lat, lng, accuracy_m, captured_at: new Date(latest).toISOString(), sharing: true }
    onFix(pending)
    schedule()
    pump()
  }

  function failed(e) {
    onError(new Error(e.code === 1 ? '位置情報の許可が必要です' : '測位できません。空の開けた場所で再試行してください'))
    if (e.code === 1) clearTimeout(retryTimer)
  }

  // A stationary device may produce no watch events. Request a fresh fix only after silence.
  function schedule() {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => {
      if (!controller) return
      if (measuring) { schedule(); return }
      measuring = true
      const { signal } = controller
      const before = latest
      const finish = (p, error) => {
        if (signal.aborted) return
        measuring = false
        if (latest !== before) return // watchPosition already supplied a fresher fix
        schedule()
        if (error) failed(error)
        else accept(p)
      }
      try {
        geo.getCurrentPosition(p => finish(p), e => finish(null, e), options)
      } catch (e) { finish(null, e) }
    }, retryAfter)
  }

  return {
    start() {
      if (controller) return
      controller = new AbortController()
      const { signal } = controller
      schedule()
      try {
        watch = geo.watchPosition(p => { if (!signal.aborted) accept(p) },
          e => { if (!signal.aborted) failed(e) }, options)
      } catch (e) {
        clearTimeout(retryTimer)
        controller.abort()
        controller = null
        throw e
      }
    },
    async stop() {
      controller?.abort()
      controller = null
      clearTimeout(retryTimer)
      measuring = false
      if (watch !== undefined) geo.clearWatch(watch)
      watch = pending = undefined
      clearTimeout(timer)
      await running
      await write({ sharing: false, lat: null, lng: null, accuracy_m: null, captured_at: new Date().toISOString() })
    },
  }
}
