'use strict';

// 版本检查、latest.json 和下载走同一个临时会话，不改地图窗口或资料库的代理。
const hosts = new Set([
  'api.github.com', 'github.com', 'objects.githubusercontent.com',
  'release-assets.githubusercontent.com', 'codeload.github.com',
]);

function permitted(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.has(u.hostname);
  } catch { return false; }
}

let updateSession;
async function systemSession() {
  if (!updateSession) {
    const { session } = require('electron');
    const ses = session.fromPartition('eft-tools-updates', { cache: false });
    // Chromium 会自动跟随 GitHub 的下载跳转，每一跳都必须仍在允许的 HTTPS 域名内。
    ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !permitted(details.url) }));
    await ses.setProxy({ mode: 'system' });
    updateSession = ses;
  }
  return updateSession;
}

// 超时按无数据的时间计算，不能给整个 GB 级下载设 30 秒的总时限。
async function* chunks(url, { timeoutMs = 15000, signal, session, accept, onHeaders } = {}) {
  if (!permitted(url)) throw new Error('host-not-allowed');
  const ses = session || await systemSession();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  try {
    const res = await ses.fetch(url, {
      method: 'GET', credentials: 'omit', cache: 'no-store',
      headers: { 'User-Agent': 'EFT_tools-UpdateCheck', Accept: accept || 'application/json' },
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    });
    if (res.status !== 200) throw new Error(res.status === 404 ? 'no-release' : 'http-' + res.status);
    if (res.url && !permitted(res.url)) throw new Error('host-not-allowed');
    onHeaders?.(res.headers);
    for await (const chunk of res.body) {
      timer.refresh();
      yield chunk;
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

module.exports = { chunks, permitted, systemSession };
