'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isMainThread, parentPort, workerData } = require('node:worker_threads');
const { notificationFiles, sessionModeTimeline, modeAt, normalizeMode, scanLogTailChunked, scanLogRoot } = require('./quest-events');

const modes = ['pve', 'regular', 'pvps'];

// 同一通知可能跨块重读。每模式每任务只留最后一条，时间相同时优先终态。
const rank = { started: 1, failed: 2, completed: 3 };
function scanHistory(root, cutoffs = {}, since = 0, progress = () => {}) {
  const dirs = fs.readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^log_/i.test(d.name));
  const stats = { sessions: dirs.length, files: 0, errors: 0 };
  const last = new Map();
  for (const [index, dir] of dirs.entries()) {
    const folder = path.join(root, dir.name);
    const files = notificationFiles(folder);
    const timeline = files.length ? sessionModeTimeline(folder) : [];
    for (const file of files) {
      stats.files++;
      scanLogTailChunked(file, {
        maxBytes: Number.MAX_SAFE_INTEGER,
        onReadError: () => { stats.errors++; },
        onEvent(ev) {
          const mode = normalizeMode(modeAt(timeline, ev.dt));
          const dt = ev.dt >= 1e12 ? ev.dt : (ev.dt || 0) * 1000;
          if (dt < Math.max(cutoffs[mode] || 0, since)) return;
          const key = mode + ':' + ev.questId;
          const prev = last.get(key);
          if (prev && (prev.dt > dt || (prev.dt === dt && rank[prev.status] >= rank[ev.status]))) return;
          last.set(key, { mode, dt, questId: ev.questId, status: ev.status, eventId: ev.eventId });
        },
      });
    }
    progress(index + 1, dirs.length);
  }
  return { stats, events: [...last.values()].sort((a, b) => b.dt - a.dt) };
}

function selectImport(events, mode, cutoff, current) {
  if (!modes.includes(mode)) throw new Error('只能导入已识别模式');
  // 预览期间实时监听仍在工作，不能用旧通知覆盖刚刚完成的任务。
  const known = new Map();
  for (const e of current) {
    if (e.mode === mode) known.set(e.questId, Math.max(known.get(e.questId) || 0, e.dt || 0));
  }
  return events.filter(e => e.mode === mode && e.dt >= cutoff &&
    (!known.has(e.questId) || e.dt > known.get(e.questId)));
}

if (!isMainThread && require.main === module) {
  const { root, recent, cutoffs, since } = workerData;
  if (recent) {
    const scan = scanLogRoot(root, { maxSessions: 12, log: log => parentPort.postMessage({ log }) });
    parentPort.postMessage({ result: { events: scan.events } });
  } else {
    let lastSent = 0;
    const result = scanHistory(root, cutoffs, since, (done, total) => {
      if (Date.now() - lastSent < 160 && done < total) return;
      lastSent = Date.now();
      parentPort.postMessage({ progress: { done, total } });
    });
    parentPort.postMessage({ result });
  }
}

module.exports = { scanHistory, selectImport };
