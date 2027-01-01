const states = { all: '全部', started: '进行中', completed: '已完成', failed: '失败', unknown: '未收录' };
const labels = { regular: 'PVP', pve: 'PVE', pvps: 'PVPS', unknown: '未知模式' };
const fmt = t => t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—';

export function setupQuestSync({ api, quest, toggleLogSync, ensureQuestData, applyQuestLogProgress, snapshot, active }) {
  const el = id => document.getElementById('qs-' + id);
  const dialog = el('dialog');
  const message = text => { el('message').textContent = text; };
  let tasks = new Map();
  let preview = null;
  let filter = 'all';
  let busy = '';
  let generation = 0;

  function rowsFor(mode, data) {
    if (preview) return preview.events.filter(e => e.mode === mode);
    const m = data?.modes?.[mode];
    if (!m) return [];
    const rows = new Map();
    for (const [key, status] of [['checked','started'], ['failed','failed'], ['done','completed']]) {
      for (const questId of m[key]) rows.set(questId, { questId, status, dt: m.timestamps?.[questId] });
    }
    return [...rows.values()].sort((a, b) => (b.dt || 0) - (a.dt || 0));
  }

  function render(data = snapshot()) {
    if (!dialog.open) return;
    const mode = el('mode').value;
    const paused = quest.ui.logSync === false;
    const rows = rowsFor(mode, data);
    const cutoff = preview?.cutoffs?.[mode] || data?.modes?.[mode]?.cutoff;
    el('toggle').textContent = paused ? '恢复自动同步' : '暂停自动同步';
    el('scan').textContent = busy === 'scan' ? '取消扫描' : '扫描全部会话';
    el('scan').disabled = !!busy && busy !== 'scan';
    for (const id of ['recent', 'toggle', 'since', 'back', 'mode']) el(id).disabled = !!busy;
    el('back').hidden = el('apply').hidden = !preview;
    el('apply').disabled = !!busy || paused || mode !== active() || !rows.length || !tasks.size;
    el('apply').textContent = '合并到 ' + labels[active()];
    const info = ['当前游戏 ' + labels[active()], paused ? '同步已暂停' : '自动同步中'];
    if (cutoff) info.push('转生界限 ' + fmt(cutoff));
    if (!preview) info.push('上次同步 ' + fmt(data?.at));
    else if (mode !== active()) info.push('仅可合并当前游戏模式');
    else info.push('合并该模式全部结果，筛选只影响显示');
    el('detail').textContent = info.join(' · ');

    const query = el('search').value.trim().toLowerCase();
    const counts = { all: rows.length, started: 0, completed: 0, failed: 0, unknown: 0 };
    const body = document.createDocumentFragment();
    for (const { questId, status, dt } of rows) {
      const task = tasks.get(questId);
      const name = task?.name || questId;
      const trader = quest.tradersById?.get(task?.trader)?.name || '—';
      counts[task ? status : 'unknown']++;
      if (filter !== 'all' && filter !== (task ? status : 'unknown')) continue;
      if (query && ![name, trader, questId].join(' ').toLowerCase().includes(query)) continue;
      const row = document.createElement('tr');
      row.dataset.state = status;
      row.title = questId;
      for (const text of [name, trader, states[status], fmt(dt)]) {
        const td = document.createElement('td');
        td.textContent = text;
        row.append(td);
      }
      body.append(row);
    }
    el('rows').replaceChildren(body);
    el('empty').hidden = !!el('rows').childElementCount;
    el('empty').textContent = rows.length ? '没有匹配的任务' : '该模式下暂无任务通知';
    for (const button of el('filters').children) {
      const key = button.dataset.filter;
      button.textContent = states[key] + ' ' + counts[key];
      button.setAttribute('aria-pressed', String(filter === key));
    }
  }

  for (const key of Object.keys(states)) {
    const btn = document.createElement('button');
    btn.dataset.filter = key;
    btn.onclick = () => { filter = key; render(); };
    el('filters').append(btn);
  }
  el('mode').onchange = () => { filter = 'all'; render(); };
  el('search').oninput = () => render();
  el('close').onclick = () => dialog.close();
  dialog.addEventListener('keydown', e => e.stopPropagation());
  dialog.onclose = () => {
    generation++;
    if (busy === 'scan') api.cancelQuestHistory();
    busy = '';
    preview = null;
  };
  const hint = '显示已读取的任务通知。全量扫描先预览，日期留空可回溯全部会话，已设转生界限仍生效。';
  el('back').onclick = () => { preview = null; message(hint); render(); };
  el('since').onchange = () => { if (preview) el('back').click(); };
  el('toggle').onclick = async () => { await toggleLogSync(); render(); };
  api.onQuestScanProgress(({ done, total }) => {
    if (busy === 'scan') message('正在扫描会话 ' + done + ' / ' + total);
  });
  async function run(kind, action) {
    const id = ++generation;
    busy = kind;
    render();
    try {
      const result = await action();
      if (id !== generation) return;
      if (result?.error) return message(result.error);
      if (kind === 'scan') {
        preview = result;
        filter = 'all';
        el('search').value = '';
        const { sessions, files, errors } = result.stats;
        message('预览 · ' + sessions + ' 个会话，' + files + ' 个日志，' + result.events.length +
          ' 条任务状态（含其他模式）。' + (errors ? errors + ' 个文件读取异常。' : '') +
          '未收录的 ID 可供核查，未知模式不导入。');
      } else {
        preview = null;
        const data = kind === 'apply' ? result.snapshot : result;
        if (data) applyQuestLogProgress(data);
        message(kind === 'apply' ? '已合并 ' + result.added + ' 条新通知，保留手动忽略的任务。'
          : data ? '已重读近期日志。' : '没有读到任务通知，请检查日志目录。');
      }
    } catch (e) {
      if (id === generation) message('操作失败，请检查日志目录和 app.log');
    } finally {
      if (id === generation) { busy = ''; render(); }
    }
  }
  el('recent').onclick = () => {
    message('正在读取近期日志…');
    run('recent', () => api.questLogSync());
  };
  el('scan').onclick = () => {
    if (busy === 'scan') { api.cancelQuestHistory(); return; }
    const date = el('since').value;
    if (!el('since').reportValidity()) return;
    preview = null;
    message('正在读取全部会话…');
    run('scan', () => api.scanQuestHistory(date ? new Date(date + 'T00:00:00').getTime() : 0));
  };
  el('apply').onclick = () => {
    const mode = el('mode').value;
    if (!preview || mode !== active() || !confirm('将本次预览中 ' + labels[mode] +
      ' 的全部新通知合并到任务栏和任务线？旧档案可能包含过期任务，请先确认起始日期。')) return;
    run('apply', () => api.applyQuestHistory(preview.at, mode));
  };
  async function open() {
    el('mode').value = active();
    el('search').value = '';
    filter = 'all';
    dialog.showModal();
    message(hint);
    render();
    try {
      const [cfg, dump] = await Promise.all([api.getConfig(), ensureQuestData()]);
      el('path').textContent = cfg.logsPath || '尚未设置日志目录，请前往设置 → 目录。';
      tasks = new Map(dump.tasks.map(t => [t.id, t]));
      render();
    } catch { message('无法加载任务库或配置，请检查 app.log'); }
  }
  document.getElementById('quest-sync-open').onclick = open;
  document.getElementById('set-sync-open').onclick = open;
  return render;
}
