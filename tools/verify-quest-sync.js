'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { waitFor, waitForTarget, evaluate } = require('./lib/cdp');
const { createReport } = require('./lib/suite');

async function main() {
  const port = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7));
  const dir = process.env.TAKOV_USER_DATA;
  assert(dir && path.basename(dir).startsWith('takov-verify-quest-sync-'), '仅限 verify-all 的隔离实例');
  const logs = path.join(dir, 'logs');
  const target = await waitForTarget(port, t => t.url.endsWith('/map.html'), 30000);
  const ev = expr => evaluate(target.webSocketDebuggerUrl, expr);
  const report = createReport('任务同步管理');
  const check = async (name, expr) => report.check(name, await waitFor(() => ev(expr), 8000));
  assert(await waitFor(() => ev('!!window.__quest?.dump?.tasks?.length'), 30000));
  assert.equal(await ev('window.api.getConfig().then(c => c.logsPath)'), logs);
  const id = await ev('window.__quest.dump.tasks[0].id');
  assert(await waitFor(() => ev('window.__quest.progressMode === "pve"'), 20000),
    '等待主进程将首屏模式同步到任务栏');
  // 只在最早的会话写任务，自动回扫最近 12 个会话不能提前把它勾上。
  for (let i = 13; i >= 1; i--) {
    const folder = path.join(logs, 'log_2026.11.' + String(i).padStart(2, '0') + '_15-00-00_1.0.0');
    fs.mkdirSync(folder);
    if (i !== 1) continue;
    fs.writeFileSync(path.join(folder, 'application_000.log'), '2026-11-01 15:00:00.000|Info|Session mode: Pve');
    fs.writeFileSync(path.join(folder, 'push-notifications_000.log'), JSON.stringify({
      type: 'new_message', eventId: 'history-only', message: {
        type: 10, dt: Date.parse('2026-11-01T15:10:00') / 1000, templateId: id + ' description',
      },
    }));
  }
  const click = id => ev('document.getElementById(' + JSON.stringify(id) + ').click()');
  await click('btn-quest-center');
  await check('出发清单已就绪', 'document.querySelector("#plan-content h3")?.textContent === "出发清单"');
  await click('plan-sync');
  await check('管理页已打开，读取隔离目录', 'document.querySelector("#qs-dialog").open && document.querySelector("#qs-path").textContent.includes("takov-verify-")');
  await click('qs-scan');
  await check('找到第 13 个会话中的任务', 'document.querySelector("#qs-message").textContent.includes("13 个会话") && document.querySelectorAll("#qs-rows tr").length === 1');
  const selected = 'window.__quest.checked.has(' + JSON.stringify(id) + ')';
  report.check('预览不改变进度', !(await ev(selected)));
  await ev('document.querySelector("#qs-filters [data-filter=completed]").click()');
  await check('筛选已完成', '!document.querySelector("#qs-empty").hidden');
  await ev('document.querySelector("#qs-filters [data-filter=started]").click()');
  await check('筛选进行中', 'document.querySelector("#qs-rows tr")?.dataset.state === "started"');
  await ev('(()=>{ const s=document.querySelector("#qs-mode"); s.value="regular";s.dispatchEvent(new Event("change")) })()');
  await check('跨模式不可导入', 'document.querySelector("#qs-apply").disabled');
  await ev('(()=>{ const s=document.querySelector("#qs-mode"); s.value="pve";s.dispatchEvent(new Event("change"));const old=window.confirm;try{window.confirm=()=>true;document.querySelector("#qs-apply").click()}finally{window.confirm=old} })()');
  await check('合并后勾选任务', selected);
  await check('合并结果保存到 PVE 配置', 'window.api.getConfig().then(c => c.quests.byMode?.pve?.checked.includes("' + id + '"))');
  await click('qs-close');
  await check('日志导入后出发清单自动更新', 'document.querySelector("#plan-list button")?.dataset.taskId === "' + id + '" && !!document.querySelector("#plan-content .plan-link")');
  await click('plan-close');
  await click('quest-sync-open');
  await check('任务栏入口可重开', 'document.querySelector("#qs-dialog").open');
  await click('qs-close');
  await click('set-sync-open');
  await check('设置页入口可重开', 'document.querySelector("#qs-dialog").open && document.querySelector("#qs-apply").hidden');
  if (!report.finish()) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
