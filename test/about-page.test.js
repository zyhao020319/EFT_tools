'use strict';

/**
 * 品牌名与"关于"页面（v2.0 用户明确要求的界面改动，用静态检查钉住，避免以后回退）：
 *   1) 标题去掉"离线" -> 塔科夫地图（之前误写成"塔可夫"，全库统一改回正确写法）；
 *      2026-11-11 起对外名再加后缀 -> 「EFT_tools」（用户指定，appId/文件夹不动）
 *   2) 左上角不再挂"纯本地"徽标（v2.0 起有可选的房间联机，"纯本地"不再准确）
 *   3) 新增"关于"弹窗：版本号 + GitHub 地址 + 功能简介
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');

/** 用户可见的文本文件里一个"塔可夫"都不能再留（游戏叫「逃离塔科夫」） */
const TEXT_FILES = [
  'renderer/map.html', 'renderer/map.js', 'renderer/map.css', 'renderer/minimap.js',
  'main.js', 'preload.js', 'package.json', 'README.md',
  'server/README.md', 'server/package.json', 'server/docker-compose.yml', 'server/server.js',
  '.github/workflows/build.yml',
];

test('品牌名：一律写「塔科夫」，不再出现误写的「塔可夫」', () => {
  for (const f of TEXT_FILES) {
    assert.ok(!read(f).includes('塔可夫'), `${f} 里还有误写的「塔可夫」`);
  }
  const pkg = JSON.parse(read('package.json'));
  assert.strictEqual(pkg.productName, 'EFT_tools');
  // 2026-12-01 起只发目录版 zip，产物名挂在 build.win.artifactName 上（portable 配置已删）。
  assert.strictEqual(pkg.build.win.executableName, 'EFT_tools');
  const artifact = (pkg.build.win && pkg.build.win.artifactName) || '';
  assert.ok(/^EFT_tools_v/.test(artifact), `产物名格式异常：${artifact}`);
  assert.ok(!artifact.includes('离线'), '产物名不该带「离线」');
});

test('品牌名：标题里不再有"离线"，左上角不再有"纯本地"徽标', () => {
  const html = read('renderer/map.html');
  assert.ok(html.includes('<title>EFT_tools</title>'), '窗口标题应为「EFT_tools」');
  assert.ok(html.includes('<h1>EFT_tools</h1>'), '左上角标题应为「EFT_tools」');
  assert.ok(!html.includes('塔科夫离线地图'), 'map.html 里不该再有旧名字');
  assert.ok(!html.includes('纯本地'), '左上角「纯本地」徽标应已移除');

  const main = read('main.js');
  assert.ok(main.includes("const APP_TITLE = 'EFT_tools';"), '窗口标题常量应改名为「EFT_tools」');
  assert.ok(!main.includes('塔科夫离线地图'), 'main.js 里不该再有旧名字');

  const pkg = JSON.parse(read('package.json'));
  assert.strictEqual(pkg.productName, 'EFT_tools');
  assert.strictEqual(pkg.build.productName, 'EFT_tools');
  assert.ok(!((pkg.build.win && pkg.build.win.artifactName) || '').includes('离线'), '产物名不再带「离线」');
  assert.ok(!pkg.description.includes('纯本地'), '包描述里不该再写「纯本地」');

  const yml = read('.github/workflows/build.yml');
  assert.ok(!yml.includes('塔科夫离线地图'), 'Release 标题不该再有旧名字');
  assert.ok(yml.includes('name: EFT_tools_v${{ steps.ver.outputs.version }}'));
  assert.ok(yml.includes('EFT_tools_v${{ steps.ver.outputs.version }}-win-x64.zip'));
  assert.ok(read('tools/make-release-zip.js').includes('EFT_tools_v${version}-win-x64.zip'));
  assert.ok(read('tools/make-release-zip.js').includes("entries[0].rel !== 'EFT_tools.exe'"));
  assert.ok(read('renderer/splash.html').includes('<title>EFT_tools</title>'));
  assert.ok(read('tools/make-splash.js').includes('class="t title">EFT_tools</div>'));
  assert.ok(read('updater/updater.csproj').includes('<AssemblyName>EFT_tools-updater</AssemblyName>'));
});

test('关于弹窗：版本号 / 本项目地址 / 原项目地址 / 功能简介齐全，入口也都接好了', () => {
  const html = read('renderer/map.html');
  for (const id of ['about-dialog', 'about-ver', 'about-repo', 'about-myrepo', 'btn-about', 'settings-about']) {
    assert.ok(html.includes(`id="${id}"`), `缺少 #${id}`);
  }
  // 「本项目地址」= 用户自己的发布仓库（自动更新的来源，也是下载页）。
  assert.match(
    html,
    /id="about-myrepo" href="https:\/\/github\.com\/zyhao020319\/EFT_tools"/,
    '关于页要给出本项目（自己的发布仓库）地址',
  );
  // 「原项目地址」= 上游 NepPure/tarkov-offline-map，属于署名，不能跟着改。
  assert.match(
    html,
    /id="about-repo" href="https:\/\/github\.com\/NepPure\/tarkov-offline-map"/,
    '关于页必须保留原项目地址（二次开发的署名）',
  );
  assert.ok(html.includes('原项目地址'), '关于页的链接标签应是「原项目地址」（不是「开源地址」）');
  assert.ok(!html.includes('开源地址'), '「开源地址」这个说法已经改成「原项目地址」');
  assert.ok(/二次开发得到/.test(html), '关于页的简介应写明是在 AquaMap 上二次开发');
  assert.ok(html.includes('id="about-author" href="https://github.com/zyhao020319"'));
  for (const kw of ['日志识图', '截图定位', '悬浮小地图', '标记与图例', '任务清单', '手动标注', '房间联机']) {
    assert.ok(html.includes(kw), `关于页缺少功能说明：${kw}`);
  }

  const js = read('renderer/map.js');
  assert.match(js, /function openAbout\(\)/, 'map.js 里应有 openAbout()');
  assert.ok(js.includes("$('#btn-about').addEventListener('click', openAbout)"), '顶栏「关于」按钮要接上');
  assert.ok(js.includes("$('#about-dialog').showModal()"), 'openAbout 要打开关于弹窗');
  assert.ok(js.includes("$('#settings-about')"), '设置弹窗里也要有「关于」入口');
  assert.ok(js.includes('api.openExternal'), '原项目地址应交给系统浏览器打开（渲染层不跳转）');
  assert.ok(js.includes('st.appVersion'), '版本号从主进程状态里取，不写死');

  const main = read('main.js');
  assert.ok(main.includes('state.appVersion = app.getVersion();'), '主进程应下发自己的版本号');
});

test('README 与关于页提示当前维护者和 Fork 来源，移除上游推广', () => {
  for (const file of ['README.md', 'renderer/map.html']) {
    const page = read(file);
    assert.ok(page.includes('https://github.com/zyhao020319/EFT_tools/issues'));
    assert.ok(page.includes('https://github.com/Watermiao1/Aquamap'));
    assert.ok(page.includes('https://github.com/NepPure/tarkov-offline-map'));
    assert.doesNotMatch(page, /ifdian|爱发电|赞助|QQ\s*群/i);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, '.github/FUNDING.yml')));
  assert.ok(read('renderer/map.js').includes('#about-dialog a[href^="http"]'));
  assert.equal(JSON.parse(read('package.json')).author, 'zyhao020319');
});
