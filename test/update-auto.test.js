'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { startupDelay, createSchedule, INTERVAL, RETRY } = require('../src/update-schedule');
const { permitted } = require('../src/update-network');
const { API_LATEST, RELEASES_PAGE, checkLatest, canDownload, downloadAsset } = require('../src/update-check');

const file = 'EFT_tools_v2.0.0-win-x64.zip';
const url = RELEASES_PAGE + '/download/v2.0.0/' + file;
const sha256 = createHash('sha256').update('test').digest('hex');
const asset = { name: file, browser_download_url: url, digest: 'sha256:' + sha256 };
const release = { tag_name: 'v2.0.0', assets: [{ name: 'delta-win-x64.zip' }, asset] };
const currentVersion = '1.1.0';
const check = fetch => checkLatest({ currentVersion, session: { fetch } });

test('启动时仅对确认过的当前版本限流，过期、时钟回拨和版本变化都能恢复检查', () => {
  const now = Date.now();
  const settings = { lastUpdateCheckAt: new Date(now).toISOString(), updateConfirmedVersion: currentVersion };
  assert.equal(INTERVAL, 21600000);
  assert.equal(RETRY, 1800000);
  assert.equal(startupDelay(settings, currentVersion, now + 50000), INTERVAL - 50000);
  for (const t of [now - 1, now + INTERVAL, now + INTERVAL - 1]) {
    assert.equal(startupDelay(settings, currentVersion, t), 8000);
  }
  assert.equal(startupDelay(settings, '1.2.0', now), 8000);
  assert.equal(startupDelay({}, currentVersion, now), 8000);
  assert.equal(startupDelay({ ...settings, updateConfirmedVersion: '' }, currentVersion, now), 8000);
});

test('重排和关闭定时器不产生重复检查', () => {
  const pending = new Map();
  const checkNow = () => {};
  const schedule = createSchedule(checkNow, {
    setTimeout(fn, delay) { const t = {}; pending.set(t, { fn, delay }); return t; },
    clearTimeout(t) { pending.delete(t); },
  });
  schedule.schedule(INTERVAL);
  schedule.schedule(RETRY);
  assert.deepEqual([...pending.values()], [{ fn: checkNow, delay: RETRY }]);
  schedule.stop();
  assert.equal(pending.size, 0);
});

test('检查最新版不带凭据，优先选择完整包，排除跨仓库附件、预发布版和冲突摘要', async () => {
  const r = await check(async (address, opts) => {
    assert.equal(address, API_LATEST);
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.cache, 'no-store');
    return Response.json(release);
  });
  assert.ok(canDownload(r));
  assert.equal(r.sha256, sha256);
  assert.equal(canDownload({ ...r, sha256: null }), false);
  assert.equal(canDownload({ ...r, asset: { ...asset, browser_download_url: 'https://github.com/other/' + file } }), false);
  assert.equal((await check(() => Response.json({ ...release, prerelease: true }))).hasUpdate, false);
  assert.equal((await check(() => Response.json({ ...release, body: 'SHA256 ' + 'f'.repeat(64) }))).error, 'digest-conflict');
});

test('403/429 使用同仓库清单，拒绝不匹配的附件，不绕过代理重试其他错误', async () => {
  for (const status of [403, 429, 503]) {
    const calls = [];
    const r = await check(address => {
      calls.push(address);
      if (calls.length === 1) return new Response('', { status });
      return Response.json({ version: '2.0.0', file, url, sha256 });
    });
    if (status === 503) {
      assert.equal(r.error, 'http-503');
      assert.equal(calls.length, 1);
    } else {
      assert.deepEqual(calls, [API_LATEST, RELEASES_PAGE + '/latest/download/latest.json']);
      assert.ok(canDownload(r));
    }
  }
  const r = await check(address => address === API_LATEST ? new Response('', { status: 403 })
    : Response.json({ version: '2.0.0', file, url: url + '?other', sha256 }));
  assert.equal(r.error, 'bad-manifest');
});

test('限制初始和最终请求地址并响应后台检查取消', async () => {
  for (const bad of ['http://github.com', 'https://github.com.example.org', 'https://u@github.com', 'https://github.com:8080']) {
    assert.equal(permitted(bad), false);
  }
  assert.ok(permitted('https://release-assets.githubusercontent.com/test'));
  assert.equal((await check(() => ({ status: 200, url: 'https://example.org' }))).error, 'host-not-allowed');
  const controller = new AbortController();
  const pending = checkLatest({ currentVersion, signal: controller.signal, session: {
    fetch: async (_, opts) => {
      controller.abort(new Error('cancelled'));
      opts.signal.throwIfAborted();
    },
  } });
  assert.equal((await pending).error, 'cancelled');
});

test('流式下载只在校验通过后落盘，错误不覆盖旧文件且清理临时文件', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eft-test-update-'));
  const dest = path.join(dir, file);
  t.after(() => {
    for (const f of [dest, dest + '.part']) if (fs.existsSync(f)) fs.unlinkSync(f);
    fs.rmdirSync(dir);
  });
  const session = { fetch: () => new Response('test', { headers: { 'content-length': '4' } }) };
  const r = await downloadAsset(url, dest, { session, expectedSha256: sha256 });
  assert.ok(r.ok, r.error);
  assert.equal(r.size, 4);
  assert.equal((await downloadAsset(url, dest, { session })).error, 'missing-sha256');
  session.fetch = () => new Response('wrong');
  assert.equal((await downloadAsset(url, dest, { session, expectedSha256: sha256 })).error, 'sha256-mismatch');
  assert.equal(fs.readFileSync(dest, 'utf8'), 'test');
  assert.ok(!fs.existsSync(dest + '.part'));
});
