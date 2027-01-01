import { mapBringList, typeLabel } from '../common/quest-filter.js';
import { UNASSIGNED, filterIndex, firstPoint, indexQuests, raidPlan, statusOf } from './planner.js';

const statuses = { active: '进行中', all: '全部任务', done: '已完成', ignored: '不想做 / 失败', other: '未勾选' };

export function setupQuestCenter({
  quest, load, modeLabel, itemName, escapeHtml: esc, setChecked, setDone,
  guideContent, wireGuide, gotoMap, hasMap,
}) {
  const dialog = document.getElementById('quest-center');
  const el = id => document.getElementById('plan-' + id);
  const list = el('list'), content = el('content'), query = el('q');
  const status = el('status'), map = el('map');
  const progress = () => quest.byMode[quest.progressMode];
  const options = () => ({ itemName, hiddenObjectives: quest.hiddenObjectives, showKill: quest.ui.showKill });
  const name = id => quest.dump.maps[id]?.name || '未指定地图';
  let index, byId, source, selected, mode;
  let filter = 'active', explicitFilter = false;
  let plan;

  function taskLink(row) {
    return `<button class="plan-link" data-task-id="${esc(row.task.id)}">${esc(row.task.name)}</button>`;
  }

  function carry(bring) {
    const keys = bring.keys.map(k =>
      `<span title="${esc(k.tasks.join('、'))}">钥匙 · ${esc(k.names.join(' 或 '))}</span>`);
    const items = bring.items.map(it =>
      `<span title="${esc(it.tasks.join('、'))}">${esc(it.name)} ×${it.count}${it.alt ? '（' + it.alt + ' 种任选）' : ''}</span>`);
    const unknown = bring.unknown ? `<span>另有 ${bring.unknown} 项未收录</span>` : '';
    return keys.length || items.length || unknown
      ? `<div class="plan-carry">${keys.join('')}${items.join('')}${unknown}</div>`
      : '<p class="plan-muted">未收录需带入的钥匙或物品</p>';
  }

  function mapButton(id, located) {
    return hasMap(id)
      ? `<button data-goto="${esc(id)}">${located ? '定位到地图' : '打开地图'} ↗</button>`
      : '<small>暂无底图</small>';
  }

  function overview() {
    const scope = filter === 'active' ? map.value : '';
    const cards = plan.groups.filter(g => !scope || g.id === scope).map(g => {
      const loose = g.id === UNASSIGNED;
      return `<article class="plan-card">
        <div class="plan-row"><h4>${esc(name(g.id))}</h4>
          <small>${g.rows.length} 个任务${loose ? '' : ' · 可定位 ' + g.located.length + ' 个'}</small>
          ${loose ? '' : mapButton(g.id, g.located.length)}
        </div>
        <div class="plan-links">${g.rows.map(taskLink).join('')}</div>
        ${loose ? '<p class="plan-muted">含交付、通用目标或地图资料缺失的任务，请点任务名核对目标。</p>' : carry(g.bring)}
      </article>`;
    });
    content.innerHTML = `<h3>出发清单</h3>
      <p class="plan-muted">进行中 ${plan.active} 个 · 涉及 ${plan.mapCount} 张地图 · 跨图任务在相关地图分别列出</p>
      ${scope ? '<p class="plan-scope">当前筛选 · ' + esc(name(scope)) + ' <button data-action="home">显示全部地图</button></p>' : ''}
      ${cards.length ? cards.join('') : `<div class="plan-empty">
        <h4>${scope ? '此分类下没有进行中的任务' : '还没有进行中的任务'}</h4>
        <p>从日志导入进度，或在全部任务中找到要做的任务并加入进行中。</p>
        <button data-action="sync">同步管理</button> <button data-action="browse">浏览全部任务</button>
      </div>`}`;
  }

  function detail(row) {
    const { task, trader, ids } = row;
    const p = progress();
    const current = statusOf(task.id, p);
    const done = current === 'done';
    const prereqs = (task.requires || []).map(id => byId.get(id)).filter(Boolean);
    const objectives = (task.objectives || []).map(o => {
      const places = new Set([...(o.maps || []), ...(o.zones || []).map(z => z.map), ...(o.spots || []).map(s => s.map)]);
      const where = ids.filter(id => places.has(id)).map(name).join('、');
      const hidden = quest.hiddenObjectives.has(o.id);
      return `<li><small>${esc(where || typeLabel(o.type))}${o.optional ? ' · 可选' : ''}${hidden ? ' · 地图已隐藏' : ''}</small>
        ${esc(o.text || typeLabel(o.type))}${o.count > 1 ? ' ×' + esc(o.count) : ''}</li>`;
    });
    const maps = ids.map(id => {
      if (id === UNASSIGNED) return '<p class="plan-muted">未指定地图，请核对任务目标和攻略。</p>';
      const point = firstPoint(task, id, options());
      return `<article class="plan-card"><div class="plan-row"><h4>${esc(name(id))}</h4>
        ${point ? '' : '<small>无可见坐标</small>'}${mapButton(id, point)}</div>
        ${carry(mapBringList([task], id, options()))}</article>`;
    });
    content.innerHTML = `<div class="plan-row">
        <button data-action="home">← 出发清单</button>
        <span class="plan-state" data-state="${current}">${statuses[current]}</span>
      </div>
      <h3>${esc(task.name)}</h3>
      <div class="plan-row">
        <span>${esc(trader)}${task.level ? ' · Lv' + esc(task.level) : ''}${task.kappa ? ' · Kappa' : ''}</span>
        ${done ? '' : `<button class="plan-primary" data-action="track">${current === 'active' ? '取消跟踪' : '加入进行中'}</button>`}
        ${current === 'ignored' ? '' : `<button data-action="done" title="与任务线联动，完成时推断前置并推进下一环，撤销时也会撤销后续完成状态">${done ? '撤销完成' : '标记完成'}</button>`}
      </div>
      ${prereqs.length ? '<div class="plan-links">前置任务 ' + prereqs.map(r => (p.done.has(r.task.id) ? '✓ ' : '') + taskLink(r)).join('') + '</div>' : ''}
      <h4 class="plan-heading">地图与携带物品</h4>${maps.join('')}
      <h4 class="plan-heading">任务目标</h4>
      <ul>${objectives.join('') || '<li>暂无目标数据</li>'}</ul>
      <div class="plan-guide">${guideContent(task.id) || '<p class="plan-muted">暂无离线攻略</p>'}</div>
      <small>任务数据来自 tarkov.dev · 攻略和截图来自逃离塔科夫中文 Wiki</small>`;
    wireGuide(content, selectTask);
  }

  function renderList() {
    const rows = filterIndex(index, progress(), { status: filter, map: map.value, query: query.value });
    el('count').textContent = '任务目录 · ' + rows.length;
    const scroll = list.scrollTop;
    list.innerHTML = rows.map(row => {
      const state = statusOf(row.task.id, progress());
      return `<button data-task-id="${esc(row.task.id)}" aria-pressed="${selected === row.task.id}">
        <strong>${esc(row.task.name)}</strong>
        <small><span data-state="${state}">${statuses[state]}</span> · ${esc(row.trader)} · ${esc(row.places.join('、'))}</small>
      </button>`;
    }).join('') || '<p class="plan-muted">没有符合筛选条件的任务</p>';
    list.scrollTop = scroll;
    return rows;
  }

  function selectTask(id) {
    if (id && !byId.has(id)) return;
    selected = id;
    for (const btn of list.querySelectorAll('[aria-pressed="true"]')) btn.setAttribute('aria-pressed', 'false');
    if (id) list.querySelector('[data-task-id="' + CSS.escape(id) + '"]')?.setAttribute('aria-pressed', 'true');
    el('home').setAttribute('aria-pressed', String(!id));
    if (id) detail(byId.get(id));
    else overview();
    content.scrollTop = 0;
  }

  function reset() {
    filter = 'active';
    explicitFilter = false;
    selected = null;
    query.value = map.value = '';
    list.scrollTop = content.scrollTop = 0;
  }

  function refresh() {
    if (!dialog.open || !index) return;
    if (mode !== quest.progressMode) reset();
    mode = quest.progressMode;
    el('mode').textContent = modeLabel(mode);
    const p = progress();
    plan = raidPlan(index, p, options());
    const counts = { all: index.length, active: plan.active, done: 0, ignored: 0, other: 0 };
    for (const row of index) {
      const key = statusOf(row.task.id, p);
      if (key !== 'active') counts[key]++;
    }
    status.replaceChildren(...Object.entries(statuses).map(([key, text]) =>
      new Option(text + ' · ' + counts[key], key)));
    status.value = filter;
    el('home').textContent = '出发清单 · ' + plan.active;
    el('note').textContent = '进行中来自日志、截图识别和手动勾选。可见地点自动同步到地图。清单按完整目标估算，请核对已完成的步骤。';
    const scroll = content.scrollTop;
    renderList();
    selectTask(selected);
    content.scrollTop = scroll;
  }

  function search() {
    if (!index) return;
    list.scrollTop = 0;
    const rows = renderList();
    if (filter === 'active' && !query.value) selectTask(null);
    else if (rows.length) selectTask(rows[0].task.id);
    else {
      selected = null;
      el('home').setAttribute('aria-pressed', 'false');
      content.innerHTML = '<div class="plan-empty">没有匹配的任务，请调整关键词或筛选条件。<p><button data-action="browse">浏览全部任务</button></p></div>';
    }
  }

  status.onchange = () => { explicitFilter = true; filter = status.value; search(); };
  map.onchange = search;
  query.oninput = () => {
    if (!explicitFilter) filter = status.value = query.value ? 'all' : 'active';
    search();
  };
  el('home').onclick = () => { reset(); refresh(); };
  el('close').onclick = () => dialog.close();
  for (const [key, target] of Object.entries({ sync: 'quest-sync-open', shot: 'quest-shot-add', story: 'story-open', lines: 'questline-open' })) {
    el(key).onclick = () => {
      // 任务线使用非模态窗口，不能留在模态任务中心下面。
      if (key === 'lines') dialog.close();
      document.getElementById(target).click();
    };
  }
  dialog.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      query.focus();
      query.select();
    }
  });
  dialog.addEventListener('click', async e => {
    const button = e.target.closest('button');
    if (!button || !index) return;
    const { taskId, action, goto } = button.dataset;
    if (taskId) return selectTask(taskId);
    if (action === 'home' || action === 'sync') return el(action).click();
    if (action === 'browse') {
      explicitFilter = true;
      filter = status.value = 'all';
      query.value = map.value = '';
      search();
      query.focus();
    }
    if (action === 'track') setChecked(selected, !quest.checked.has(selected));
    if (action === 'done') setDone(selected, !progress().done.has(selected));
    if (goto) {
      const row = selected ? byId.get(selected) : plan.groups.find(g => g.id === goto)?.located[0];
      const point = row && firstPoint(row.task, goto, options());
      const target = point ? { id: goto, x: point.x, z: point.z } : { id: goto };
      try {
        if (await gotoMap(target)) return dialog.close();
      } catch { /* 保留清单，方便改选地图 */ }
      el('note').textContent = '地图打开失败，请检查本地地图数据。';
    }
  });

  document.getElementById('btn-quest-center').onclick = async () => {
    dialog.showModal();
    reset();
    content.textContent = '正在载入任务与攻略…';
    try {
      await load();
      if (source !== quest.dump) {
        index = indexQuests(quest.dump, quest.tradersById, itemName);
        byId = new Map(index.map(row => [row.task.id, row]));
        source = quest.dump;
        map.replaceChildren(new Option('全部地图', ''), ...[...Object.keys(source.maps), UNASSIGNED].map(id => new Option(name(id), id)));
      }
      refresh();
    } catch (error) {
      console.warn('任务中心加载失败', error);
      content.textContent = '任务加载失败，请检查本地任务数据。';
    }
  };
  return refresh;
}
