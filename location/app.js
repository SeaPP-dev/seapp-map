let url, key
import { tracker } from './tracker.js'

const el = id => document.getElementById(id)
const status = message => { el('result').textContent = message }
const showError = e => status(e.message || '通信に失敗しました')
let session, expires, device, sharing

async function request(path, body, headers = {}) {
  const res = await fetch(url + path, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000), redirect: 'error',
  })
  if (!res.ok) throw new Error((path.startsWith('/auth') ? '認証失敗' : '送信失敗') + ' HTTP ' + res.status)
  return res
}

async function login(grant, body) {
  const res = await request('/auth/v1/token?grant_type=' + grant, body)
  session = await res.json()
  expires = Date.now() + (session.expires_in - 60) * 1000
}

async function write(row, signal) {
  if (Date.now() >= expires) await login('refresh_token', { refresh_token: session.refresh_token })
  // A stop may arrive while the auth token is being renewed.
  if (signal?.aborted) return
  await request('/rest/v1/device_locations?on_conflict=owner_id,device_id',
    { ...row, device_id: device, owner_id: session.user.id },
    { Authorization: 'Bearer ' + session.access_token, Prefer: 'resolution=merge-duplicates,return=minimal' })
  status(row.sharing ? '送信成功 ' + new Date().toLocaleTimeString() : '停止を送信し、座標を消去しました')
}

function showFix(fix) {
  el('gps').textContent = fix.lat.toFixed(6) + ', ' + fix.lng.toFixed(6) +
    '　±' + Math.round(fix.accuracy_m) + ' m　' + new Date(fix.captured_at).toLocaleString()
}

el('start').onclick = async () => {
  el('start').disabled = true
  el('stop').disabled = true
  try {
    if (!window.isSecureContext || !navigator.geolocation) throw new Error('位置情報が使えるHTTPS環境が必要です')
    const config = await (await fetch('./config.json', { cache: 'no-store' })).json()
    url = config.url
    key = config.anon_key
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key.startsWith('sb_publishable_'))
      throw new Error('config.json の接続設定を確認してください')
    device = localStorage.getItem('seapp.device') || crypto.randomUUID()
    localStorage.setItem('seapp.device', device)
    el('device').textContent = device
    status('認証中…')
    await login('password', { email: el('email').value.trim(), password: el('password').value })
    sharing = tracker(navigator.geolocation, write, showFix, showError)
    el('gps').textContent = '測位中…'
    status('測位待ち')
    sharing.start()
    el('stop').disabled = false
  } catch (e) {
    session = sharing = null
    el('stop').disabled = true
    showError(e)
    el('start').disabled = false
  } finally { el('password').value = '' }
}

el('stop').onclick = async () => {
  el('stop').disabled = true
  el('start').disabled = true
  el('gps').textContent = '停止中'
  status('停止を送信中…')
  try {
    await sharing.stop()
    session = sharing = null
    el('start').disabled = false
  } catch (e) {
    status('端末の測位は停止済み。座標消去を再試行してください。' + e.message)
    el('stop').disabled = false
    el('start').disabled = false
  }
}
