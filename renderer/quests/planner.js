import { mapBringList, questBringList, taskLocation, typeLabel } from '../common/quest-filter.js';
import { activeIds } from '../common/quest-progress.js';

export const UNASSIGNED = 'unassigned';

// 任务级 maps 已经把昼夜变体合并。目标 maps 还可能包含没有底图的变体 ID。
export function indexQuests(dump, traders, itemName) {
  return dump.tasks.map(task => {
    const maps = new Set(task.maps || []);
    const trader = traders.get(task.trader)?.name || '未知商人';
    const words = [task.name, task.nameEn, task.id, trader];
    for (const obj of task.objectives || []) {
      words.push(obj.text, typeLabel(obj.type));
      for (const id of obj.maps || []) if (dump.maps[id]) maps.add(id);
      for (const p of [...(obj.zones || []), ...(obj.spots || [])]) {
        if (dump.maps[p.map]) maps.add(p.map);
      }
    }
    const ids = [...maps].filter(id => dump.maps[id]);
    if (!ids.length) ids.push(UNASSIGNED);
    const places = ids.map(id => dump.maps[id]?.name || '未指定地图');
    const bring = questBringList(task, itemName);
    words.push(...places, ...bring.keys.flat(), ...bring.items.map(it => it.name));
    return { task, ids, places, trader, search: words.join('\n').toLowerCase() };
  });
}

export function statusOf(id, progress) {
  if (progress.done.has(id)) return 'done';
  if (progress.ignored.has(id)) return 'ignored';
  return progress.checked.has(id) ? 'active' : 'other';
}

export function filterIndex(index, progress, { status, map, query }) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return index.filter(row =>
    (status === 'all' || statusOf(row.task.id, progress) === status) &&
    (!map || row.ids.includes(map)) && terms.every(term => row.search.includes(term)));
}

// 先按任务去重计数，再按地图拆分。多图任务在每张相关地图各出现一次。
// 清单始终按全部进行中任务计算，不能因为用户搜索了一个任务就少带别的任务的物品。
export function raidPlan(index, progress, options) {
  const groups = new Map();
  const tracked = activeIds(progress);
  let active = 0;
  for (const row of index) {
    if (!tracked.has(row.task.id)) continue;
    active++;
    for (const id of row.ids) {
      if (!groups.has(id)) groups.set(id, { id, rows: [] });
      groups.get(id).rows.push(row);
    }
  }
  for (const group of groups.values()) {
    if (group.id === UNASSIGNED) continue;
    group.bring = mapBringList(group.rows.map(row => row.task), group.id, options);
    group.located = group.rows.filter(row => firstPoint(row.task, group.id, options));
  }
  const sorted = [...groups.values()].sort((a, b) =>
    Number(a.id === UNASSIGNED) - Number(b.id === UNASSIGNED) || b.rows.length - a.rows.length);
  return { active, groups: sorted, mapCount: groups.size - Number(groups.has(UNASSIGNED)) };
}

export function firstPoint(task, map, options) {
  const { zones, spots } = taskLocation(task, map, options);
  return [...zones, ...spots].find(p => Number.isFinite(p.x) && Number.isFinite(p.z));
}
