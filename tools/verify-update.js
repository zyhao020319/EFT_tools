'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { waitFor, waitForTarget, evaluate } = require('./lib/cdp');
const { createReport } = require('./lib/suite');

async function main() {
  const port = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7));
  assert(path.basename(process.env.TAKOV_USER_DATA || '').startsWith('takov-verify-update-'), '仅限隔离实例');
  const target = await waitForTarget(port, t => t.url.endsWith('/map.html'), 30000);
  const ev = expr => evaluate(target.webSocketDebuggerUrl, expr);
  const click = id => ev('document.getElementById(' + JSON.stringify(id) + ').click()');
  const report = createReport('GitHub 更新检查');
  const state = () => ev('window.api.getUpdateState()');
  const checked = async (label, prev) => {
    const ok = await waitFor(async () => {
      const u = await state();
      return !u.checking && !!u.checkedAt && u.checkedAt !== prev;
    }, 45000);
    const u = await state();
    report.check(label, ok, u.error || u.checkedAt);
    assert(ok, u.error);
    return u.checkedAt;
  };
  const first = await checked('首屏后自动连到 GitHub', '');
  await click('btn-settings');
  report.check('显示系统代理和上次检查时间', await waitFor(() =>
    ev('document.querySelector("#set-auto-update").checked && /系统代理.*上次成功检查/.test(document.querySelector("#upd-info").textContent)'), 5000));
  await click('set-auto-update');
  report.check('关闭自动检查即时生效', await waitFor(() =>
    ev('window.api.getConfig().then(c => c.autoUpdateCheck === false)'), 5000));
  await click('upd-check');
  const second = await checked('关闭后仍能手动检查', first);
  report.check('手动检查显示结果且保持自动检查关闭', await waitFor(() =>
    ev('!document.querySelector("#set-auto-update").checked && /最新版本|发现新版本/.test(document.querySelector("#upd-status").textContent)'), 5000));
  await click('set-auto-update');
  await checked('重新启用后自动检查', second);
  const u = await state();
  report.check('顶栏仅在有新版时提示，未自动下载', u.enabled && !u.downloading && !u.ready &&
    await ev('document.querySelector("#btn-update").hidden') === !u.latest);
  if (!report.finish()) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
