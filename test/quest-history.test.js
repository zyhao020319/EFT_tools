'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Worker } = require('node:worker_threads');
const { scanHistory, selectImport } = require('../src/quest-history');
const id = '657315ddab5a49b71f098853';
const ts = Date.parse('2026-10-01T10:00:00') / 1000;
function notification(type, dt) {
  const suffix = { 10: 'description', 11: 'failMessageText', 12: 'successMessageText' }[type];
  return JSON.stringify({ type: 'new_message', eventId: type + '-' + dt,
    message: { type, dt, templateId: id + ' ' + suffix, items: ['not-needed'] } });
}
function fixtures(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eft-history-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (let i = 1; i <= 14; i++) fs.mkdirSync(path.join(root, 'log_' + String(i).padStart(2, '0')));
  const dir = path.join(root, 'log_01');
  fs.writeFileSync(path.join(dir, 'application_000.log'),
    '2026-10-01 09:00:00.000|Session mode: Pve\n2026-10-01 11:00:00.000|Session mode: Regular');
  fs.writeFileSync(path.join(dir, 'push-notifications_000.log'),
    [notification(12, ts + 1), notification(10, ts), notification(11, ts + 7200), notification(10, ts)].join('\n'));
  fs.writeFileSync(path.join(dir, 'output_000.log'), notification(11, ts + 10));
  fs.writeFileSync(path.join(root, 'log_02', 'output_000.log'), notification(10, ts));
  return root;
}
test('全量扫描早期会话，按任务和模式归并，优先推送，未知模式只供查看', t => {
  const root = fixtures(t);
  const { stats, events } = scanHistory(root);
  assert.deepEqual(stats, { sessions: 14, files: 2, errors: 0 });
  assert.deepEqual(events.map(e => [e.mode, e.status]), [['regular','failed'], ['pve','completed'], ['unknown','started']]);
  assert.ok(events.every(e => !('items' in e)));
  assert.throws(() => selectImport(events, 'unknown', 0, []));
  assert.equal(selectImport(events, 'regular', 0, []).length, 1);
});
test('日期与转生界限取较晚者，新收到的实时事件优先，重复导入无效', t => {
  const root = fixtures(t);
  const events = scanHistory(root, { pve: (ts+2)*1000 }, (ts+1)*1000).events;
  assert.deepEqual(events.map(e => e.mode), ['regular']);
  assert.equal(selectImport(events, 'regular', 0, events).length, 0);
  assert.equal(selectImport(events, 'regular', 0, [{ ...events[0], dt: events[0].dt+1 }]).length, 0);
  assert.equal(selectImport(events, 'regular', events[0].dt + 1, []).length, 0);
  assert.equal(scanHistory(root, {}, (ts + 8000)*1000).events.length, 0);
});
test('工作线程近期只读 12 个会话，全量返回扫描进度和预览', async t => {
  const root = fixtures(t);
  function run(recent) {
    return new Promise((resolve, reject) => {
      const w = new Worker(require.resolve('../src/quest-history'), { workerData: { root, recent } });
      let progress;
      w.on('message', m => {
        if (m.progress) progress = m.progress;
        if (m.result) resolve({ ...m.result, progress });
      });
      w.on('error', reject);
      w.on('exit', () => reject(new Error('worker exited before result')));
    });
  }
  assert.equal((await run(true)).events.length, 0);
  const all = await run(false);
  assert.deepEqual(all.progress, { done: 14, total: 14 });
  assert.equal(all.events.length, 3);
});
test('路径错误与空目录区分', t => {
  const root = fixtures(t);
  assert.throws(() => scanHistory(path.join(root, 'missing')), { code: 'ENOENT' });
  assert.equal(scanHistory(path.join(root, 'log_03')).stats.sessions, 0);
});
