'use strict';

const INTERVAL = 6 * 60 * 60 * 1000;
const RETRY = 30 * 60 * 1000;
const STARTUP = 8000;

// 只有明确查到当前版本已是最新，才跨启动限流。否则重启后会看不到上次的新版本提示。
function startupDelay(settings, version, now = Date.now()) {
  const elapsed = now - Date.parse(settings.lastUpdateCheckAt);
  if (settings.updateConfirmedVersion !== version || !Number.isFinite(elapsed) || elapsed < 0) return STARTUP;
  return Math.max(STARTUP, INTERVAL - elapsed);
}

function createSchedule(check, clock = globalThis) {
  let timer;
  function stop() {
    if (timer) clock.clearTimeout(timer);
    timer = null;
  }
  function schedule(delay) {
    stop();
    timer = clock.setTimeout(check, delay);
    timer.unref?.();
  }
  return { stop, schedule };
}

module.exports = { INTERVAL, RETRY, startupDelay, createSchedule };
