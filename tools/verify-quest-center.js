'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { waitFor, waitForTarget, evaluate, screenshot } = require('./lib/cdp');
const { createReport } = require('./lib/suite');

async function main() {
  const port = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7));
  assert(path.basename(process.env.TAKOV_USER_DATA || '').startsWith('takov-verify-quest-center-'), '仅限隔离实例');
  const target = await waitForTarget(port, t => t.url.endsWith('/map.html'), 30000);
  const ev = expr => evaluate(target.webSocketDebuggerUrl, expr);
  const report = createReport('任务中心');
  const capture = file => screenshot(target.webSocketDebuggerUrl, path.join(__dirname, '..', 'test-artifacts', file), 5000)
    .catch(error => console.warn('未生成任务中心预览', error.message));
  const check = async (name, expr) => report.check(name, await waitFor(() => ev(expr), 8000));
  const click = selector => ev('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const search = text => ev(`(()=>{ const s=document.querySelector("#plan-q");s.value=${JSON.stringify(text)};s.dispatchEvent(new Event("input")) })()`);
  assert(await waitFor(() => ev('window.__quest?.dump?.tasks?.length && window.__quest.progressMode === "pve"'), 30000));
  await click('#btn-quest-center');
  await check('空存档有引导', '!!document.querySelector("#plan-content .plan-empty")');
  await search('油料快车');
  await check('全库查询和离线攻略', 'document.querySelector("#plan-content h3")?.textContent === "油料快车" && !!document.querySelector(".plan-guide .qg-rich img[data-shot]")');
  await click('.plan-guide img[data-shot]');
  await check('截图在模态页面上层打开', '!!document.querySelector("#quest-center #shot-viewer:not(.hidden)")');
  await click('#shot-viewer-close');
  await check('浏览不勾选任务', 'window.__quest.checked.size === 0');
  await click('#plan-content [data-action=track]');
  await check('加入进行中', 'window.__quest.checked.size === 1 && document.querySelector("#plan-content [data-action=track]").textContent==="取消跟踪"');
  await capture('quest-center-detail.png');
  await search('愿者上钩');
  await click('#plan-content [data-action=track]');
  await click('#plan-home');
  await check('跨图任务按地图分组，任务总数不重复', 'document.querySelectorAll(".plan-card").length===2 && document.querySelectorAll(".plan-link").length===3 && document.querySelector("#plan-home").textContent.endsWith("2")');
  await check('按地图计算携带物品', 'document.querySelectorAll(".plan-carry").length===2 && [...document.querySelectorAll(".plan-carry")].filter(n=>n.textContent.includes("MS2000")).length===1');
  await check('清单和目录布局没有横向溢出', '["#quest-center","#plan-content","#plan-list"].every(s=>{const n=document.querySelector(s);return n.clientWidth>0 && n.scrollWidth<=n.clientWidth+1})');
  await capture('quest-center-overview.png');
  await ev(`(()=>{const s=document.querySelector("#plan-map");s.value=[...s.options].find(o=>o.text==="森林").value;s.dispatchEvent(new Event("change"))})()`);
  await check('按森林筛选后只汇总本图物品', 'document.querySelectorAll(".plan-card").length===1 && !document.querySelector(".plan-carry").textContent.includes("MS2000") && document.querySelectorAll("#plan-list button").length===1');
  await click('.plan-card [data-goto]');
  await check('切到森林，任务图层只含该图任务', 'window.__view.detail?.key==="woods" && window.__view.questItems.length===1 && !document.querySelector("#quest-center").open');
  await click('#btn-quest-center');
  await check('重开清单', 'document.querySelectorAll(".plan-card").length===2');
  await click('.plan-card [data-goto]');
  await check('回海关，地图标记与底栏携带同步', 'window.__view.detail?.key==="customs" && window.__view.questItems.length===2 && document.querySelector("#qcarry-body").textContent.includes("MS2000")');
  await click('#btn-quest-center');
  await check('重新显示进行中', 'document.querySelectorAll("#plan-list button").length===2');
  await search('油料快车');
  await click('#plan-content [data-action=track]');
  await check('取消跟踪后地图同时移除物品和地点', 'window.__view.questItems.length===1 && !document.querySelector("#qcarry-body").textContent.includes("MS2000")');
  await click('#plan-content [data-action=track]');
  await click('#plan-content [data-action=done]');
  await check('完成状态持久化且已完成的点消失', `window.api.getConfig().then(c=>{
    const id=window.__quest.dump.tasks.find(t=>t.name==="油料快车").id;
    return c.quests.byMode.pve.done.includes(id) && !window.__view.questItems.some(t=>t.id===id)
  })`);
  await click('#plan-content [data-action=done]');
  await check('撤销完成可再次跟踪', 'document.querySelector("#plan-content [data-action=track]")?.textContent==="加入进行中"');
  await search('短缺');
  await check('无地图任务有明确说明', 'document.querySelector("#plan-content").textContent.includes("未指定地图") && !document.querySelector("#plan-content [data-goto]")');
  if (!report.finish()) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
