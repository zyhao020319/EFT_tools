'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const planner = import('../renderer/quests/planner.js');
const names = { a: '宿舍钥匙', b: '备用钥匙', c: '金项链' };
const itemName = id => names[id];
const traders = new Map([['t', { name: '俄商' }]]);
const sample = {
  maps: { forest: { name: '森林' }, dock: { name: '码头' } },
  tasks: [
    { id: 'one', trader: 't', name: '埋藏', nameEn: 'Plant', maps: ['forest', 'dock'], objectives: [
      { id: 'a', text: '放在树下', type: 'plantItem', maps: ['forest'], item: 'c', count: 2,
        requiredKeys: [['a','b']], zones: [{ map: 'forest', x: 0, z: 2 }] },
      { id: 'b', type: 'shoot', maps: ['dock', 'unknown'], spots: [{ map: 'dock', x: 3, z: 4 }] },
    ] },
    { id: 'two', name: '再来一次', objectives: [
      { id: 'c', type: 'plantItem', item: 'c', count: 1, spots: [{ map: 'forest', x: 1, z: 2 }], requiredKeys: [['b','a']] },
    ] },
    { id: 'three', name: '提交材料', objectives: [{ type: 'giveItem', item: 'c', count: 4 }] },
    { id: 'four', name: '已结算', maps: ['dock'] },
    { id: 'five', name: '已放弃', maps: ['forest'] },
  ],
};
function progress() {
  return { checked: new Set(sample.tasks.map(t => t.id)), done: new Set(['four']), ignored: new Set(['five']) };
}

test('出发清单去重任务、保留无地图任务，剔除历史残留的完成与放弃状态', async () => {
  const { indexQuests, raidPlan, UNASSIGNED } = await planner;
  const index = indexQuests(sample, traders, itemName);
  const { active, mapCount, groups } = raidPlan(index, progress(), { itemName });
  assert.equal(active, 3);
  assert.equal(mapCount, 2);
  assert.deepEqual(groups.map(g => g.id), ['forest', 'dock', UNASSIGNED]);
  assert.deepEqual(groups.map(g => g.rows.length), [2,1,1]);
  assert.deepEqual(groups[0].bring.items.map(i => [i.name, i.count]), [['金项链', 3]]);
  assert.deepEqual(groups[0].bring.keys.map(k => k.names), [['宿舍钥匙', '备用钥匙']]);
  assert.equal(groups[1].bring.empty, true);
  assert.equal(groups[2].rows[0].task.id, 'three');
});

test('只在本图定位，隐藏的目标也从携带清单移除，击杀区跟随地图设置', async () => {
  const { indexQuests, raidPlan, firstPoint } = await planner;
  const index = indexQuests(sample, traders, itemName);
  const options = { itemName, hiddenObjectives: new Set(['a']) };
  const { groups } = raidPlan(index, progress(), options);
  assert.equal(groups[0].bring.items[0].count, 1);
  assert.deepEqual(groups[0].located.map(r => r.task.id), ['two']);
  assert.equal(groups[1].located.length, 0);
  assert.equal(firstPoint(sample.tasks[0], 'forest', {}).x, 0);
  assert.equal(firstPoint(sample.tasks[0], 'dock', { showKill: true }).x, 3);
  assert.equal(firstPoint(sample.tasks[0], 'forest', options), undefined);
});

test('目录能按地图、物品、商人、英文名和目标组合检索，筛选不修改存档', async () => {
  const { indexQuests, filterIndex, UNASSIGNED } = await planner;
  const index = indexQuests(sample, traders, itemName);
  const p = progress();
  const find = (query, map = '', status = 'all') => filterIndex(index, p, { query, map, status }).map(r => r.task.id);
  assert.deepEqual(find(' 俄商  树下 PLANT 森林 备用钥匙'), ['one']);
  assert.deepEqual(find('金项链', 'forest', 'active'), ['one', 'two']);
  assert.deepEqual(find('', UNASSIGNED), ['three']);
  assert.deepEqual(find('', '', 'ignored'), ['five']);
  assert.deepEqual(find('', 'dock', 'done'), ['four']);
  assert.deepEqual(p, progress());
});

test('切换角色后按当前进度重新汇总，不串存档', async () => {
  const { checkedOf, serializeByMode } = await import('../renderer/common/quest-progress.js');
  const { indexQuests, raidPlan } = await planner;
  const index = indexQuests(sample, traders, itemName);
  const p = progress(), other = progress();
  other.checked.clear();
  const cfg = { byMode: serializeByMode({ pve: p, regular: other }) };
  assert.deepEqual(checkedOf(cfg, 'pve'), ['one', 'two', 'three']);
  assert.deepEqual(checkedOf(cfg, 'regular'), []);
  assert.equal(p.checked.size, 5);
  assert.equal(raidPlan(index, other, { itemName }).active, 0);
  assert.equal(raidPlan(index, p, { itemName }).active, 3);
});
