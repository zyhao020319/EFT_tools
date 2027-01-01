'use strict';

/**
 * 自动更新：检查 / 下载 / 校验（2026-12-01）。
 *
 * ## 为什么不用 electron-updater
 *
 * 本项目只发**免安装目录版**（zip 解压即用），既不是 nsis 安装包、也不是 squirrel。
 * electron-updater 的"下载完自动替换、重启即新版"依赖它自己的安装器/替换脚本，
 * 对目录版没有对应路径；而且它会往应用目录写 `latest.yml`，等于给发布流程加一份
 * 必须和 Release 严格同步的额外资产。这里改为通过系统代理查询 GitHub Release 的公开 API，
 * 依赖面更小，也便于单独单测。
 *
 * ## 这套东西做哪几步
 *
 *   1. `checkLatest()`   取最新 Release，比较版本，挑出本平台的 zip 资产
 *   2. `downloadAsset()` 下载到 `<目标目录>`，边下边算 SHA256，**不落半成品**
 *   3. `verifyFile()`    对已下载文件复算 SHA256 并与期望值比对
 *
 * 替换文件的那一步**不在这里** —— 正在运行的 exe 删不掉自己也覆盖不了自己
 * （实测：改名 OK、放新文件 OK、删旧文件 EPERM），必须交给外部进程在退出后做，
 * 见 `src/update-apply.js` 与 `updater/Program.cs`。
 *
 * ## 边界
 *
 * - 只读 GitHub 公开接口，不带任何用户标识；不采集、不上传。
 * - 检查和下载都走系统代理，只接受 update-network 中列出的 GitHub HTTPS 主机。
 * - 任何错误都以 `{ ok: false, error }` 返回，不抛异常给调用方 —— 更新检查失败绝不能影响启动。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { chunks } = require('./update-network');

// 更新源。全项目只有这一处写死仓库地址（main.js 的 UPDATE_PAGE 从这里的
// RELEASES_PAGE 取，不另写一份，避免两处不一致）。
//
// Fork 独立发版。环境变量只在启动时生效，不能靠 CI 注入来切换用户的更新源。
const REPO_OVERRIDE = String(process.env.AQUAMAP_UPDATE_REPO || '').trim();
const DEFAULT_REPO = 'zyhao020319/EFT_tools';
const [OWNER, REPO] = (() => {
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(REPO_OVERRIDE);
  return m ? [m[1], m[2]] : DEFAULT_REPO.split('/');
})();
const API_LATEST = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${OWNER}/${REPO}/releases`;
const LATEST_MANIFEST = RELEASES_PAGE + '/latest/download/latest.json';

/**
 * 解析语义化版本，容忍常见的版本噪声。
 *
 * 版本号在本项目里出现过这些形态：`2.6.7`、`v2.6.7`、`2.6.6测试版`、`2.6.7-beta.1`。
 * 直接字符串比较会得到 `2.6.10 < 2.6.9` 这种错误结论，所以必须逐段比数字。
 *
 * @param {string} raw
 * @returns {{major:number,minor:number,patch:number,pre:string[],isPre:boolean}|null}
 */
function parseVersion(raw) {
  const s = String(raw == null ? '' : raw).trim().replace(/^v/i, '');
  if (!s) return null;
  // 主段：数字.数字.数字（缺位补 0）；其后允许任意分隔符接预发布/构建信息
  const m = s.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(.*)$/);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2] || 0);
  const patch = Number(m[3] || 0);
  if (![major, minor, patch].every(Number.isFinite)) return null;
  // 预发布标识：`-beta.1` 这种按 semver 处理；`测试版` 这类中文后缀整体当作预发布，
  // 否则 `2.6.6测试版` 会被认为等于甚至高于 `2.6.6`（2.6.6 正式版才是最终形态）。
  const rest = (m[4] || '').trim();
  const pre = rest
    ? rest.replace(/^[-+.\s]+/, '').split(/[.\-+]/).filter(Boolean)
    : [];
  return { major, minor, patch, pre, isPre: pre.length > 0 };
}

/**
 * 语义化版本比较（返回 >0 表示 a 更新）。
 *
 * 预发布版本低于同号正式版：`2.6.6-beta` < `2.6.6`。
 * 预发布之间按段比较，数字段按数字比，其它按字符串比（semver 的简化实现）。
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va && !vb) return 0;
  if (!va) return -1;
  if (!vb) return 1;
  for (const k of ['major', 'minor', 'patch']) {
    if (va[k] !== vb[k]) return va[k] > vb[k] ? 1 : -1;
  }
  if (va.isPre !== vb.isPre) return va.isPre ? -1 : 1;   // 有预发布标识的更低
  if (!va.isPre) return 0;
  const n = Math.max(va.pre.length, vb.pre.length);
  for (let i = 0; i < n; i++) {
    const x = va.pre[i];
    const y = vb.pre[i];
    if (x === undefined) return -1;   // 段少的一方更低（2.6.6-beta < 2.6.6-beta.1）
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      const d = Number(x) - Number(y);
      if (d) return d > 0 ? 1 : -1;
    } else if (nx !== ny) {
      // semver：数字标识的优先级**低于**字母标识（1.0.0-1 < 1.0.0-alpha）
      return nx ? -1 : 1;
    } else if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return 0;
}

/**
 * 从 Release 资产里挑出目录版 zip。
 *
 * 发布资产名由 CI 生成，形如 `EFT_tools_v1.1.0-win-x64.zip`；
 * 但历史上手工上传过中文名（`2.6.7测试版.zip`、`无糖红茶.zip`），所以匹配要宽容：
 *   - 必须是 `.zip`（排除 `.exe`、`.yml`、`SHA256SUMS.txt`）
 *   - 优先含 `win` 与 `x64`；没有的话退而求其次取任意 zip
 *   - 完全匹配不到就返回 null，由调用方退回“打开 Release 页”
 *
 * @param {Array<{name:string,size:number,browser_download_url:string}>} assets
 * @returns {object|null}
 */
function pickWindowsAsset(assets) {
  const list = (Array.isArray(assets) ? assets : [])
    .filter((a) => a && typeof a.name === 'string' && /\.zip$/i.test(a.name));
  if (!list.length) return null;
  const score = (name) => {
    const n = name.toLowerCase();
    let s = 0;
    if (/win/.test(n)) s += 4;
    if (/x64|amd64/.test(n)) s += 2;
    if (/portable/.test(n)) s -= 1;      // 已停止发布 portable，万一还在也不优先
    if (/server/.test(n)) s -= 8;        // 服务端是另一个程序，绝不能装进主程序目录
    if (/src|source/.test(n)) s -= 8;
    return s;
  };
  list.sort((a, b) => score(b.name) - score(a.name));
  return score(list[0].name) > 0 ? list[0] : list[0];
}

/**
 * 从 RELEASES 正文里提取 SHA256（CI 生成的 SHA256SUMS.txt 会被贴进正文或单独上传）。
 *
 * 支持的写法（大小写不敏感、hex 长度必须 64）：
 *   <64hex>  EFT_tools_v1.1.0-win-x64.zip
 *   EFT_tools_v1.1.0-win-x64.zip: <64hex>
 *
 * @param {string} body
 * @param {string} assetName
 * @returns {string|null} 小写 hex
 */
function findSha256(body, assetName) {
  const text = String(body || '');
  const target = String(assetName || '');
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const hex = line.match(/\b([0-9a-f]{64})\b/i);
    if (!hex) continue;
    // 行里点名了资产就只认这一行；没点名则视为通用摘要
    if (!target || line.includes(target) || !/\.\w{2,5}\b/.test(line)) {
      return hex[1].toLowerCase();
    }
  }
  return null;
}

/**
 * 把 GitHub Release JSON 归一化成内部结构。纯函数，便于单测。
 *
 * @param {object} release
 * @param {string} currentVersion
 * @param {{allowPrerelease?:boolean}} [opts]
 * @returns {{ok:boolean, error?:string, latest?:string, current?:string,
 *            hasUpdate?:boolean, asset?:object|null, sha256?:string|null,
 *            notes?:string, pageUrl?:string, publishedAt?:string}}
 */
function normalizeRelease(release, currentVersion, opts) {
  const allowPre = !!(opts && opts.allowPrerelease);
  if (!release || typeof release !== 'object') return { ok: false, error: 'empty-release' };
  const tag = String(release.tag_name || release.name || '').trim();
  const latest = tag.replace(/^v/i, '');
  if (!latest) return { ok: false, error: 'no-version' };
  const current = String(currentVersion || '').replace(/^v/i, '');

  const vLatest = parseVersion(latest);
  if (!vLatest) return { ok: false, error: 'bad-version' };
  // 用户不接收预发布版本：本程序自己发的“测试版”不该推给普通用户
  if ((vLatest.isPre || release.prerelease) && !allowPre) {
    return { ok: true, latest, current, hasUpdate: false, asset: null, sha256: null,
      notes: String(release.body || ''), pageUrl: release.html_url || RELEASES_PAGE,
      publishedAt: release.published_at || '', skipped: 'prerelease' };
  }

  const expected = 'EFT_tools_v' + latest + '-win-x64.zip';
  const asset = (Array.isArray(release.assets) && release.assets.find(a => a?.name === expected))
    || pickWindowsAsset(release.assets);
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest || '')?.[1].toLowerCase();
  const declared = findSha256(release.body, asset?.name);
  if (digest && declared && digest !== declared) return { ok: false, error: 'digest-conflict' };
  return {
    ok: true,
    latest,
    current,
    hasUpdate: compareVersions(latest, current) > 0,
    asset: asset || null,
    sha256: digest || declared,
    notes: String(release.body || ''),
    pageUrl: release.html_url || RELEASES_PAGE,
    publishedAt: release.published_at || '',
  };
}

/** 只安装本仓库发布流程生成的 Windows 完整包。 */
function canDownload(r) {
  if (!r?.hasUpdate || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(r.latest)) return false;
  const file = 'EFT_tools_v' + r.latest + '-win-x64.zip';
  return r.asset?.name === file && /^[a-f0-9]{64}$/i.test(r.sha256 || '') &&
    r.asset.browser_download_url === RELEASES_PAGE + '/download/v' + r.latest + '/' + file;
}

async function readJson(url, opts) {
  const data = [];
  let length = 0;
  for await (const buf of chunks(url, opts)) {
    length += buf.length;
    if (length > 2 * 1024 * 1024) throw new Error('response-too-large');
    data.push(buf);
  }
  try { return JSON.parse(Buffer.concat(data).toString('utf8')); }
  catch { throw new Error('bad-json'); }
}

async function checkLatest(opts = {}) {
  try {
    let json;
    try {
      json = await readJson(opts.apiUrl || API_LATEST, opts);
    } catch (err) {
      // 匿名 API 限流时，使用同一仓库随正式版发布的清单。仍使用系统代理。
      if (opts.apiUrl || opts.signal?.aborted || !['http-403', 'http-429'].includes(err.message)) throw err;
      const m = await readJson(LATEST_MANIFEST, opts);
      if (!/^[a-f0-9]{64}$/i.test(m.sha256) || !/^\d+\.\d+\.\d+$/.test(m.version) ||
          m.file !== 'EFT_tools_v' + m.version + '-win-x64.zip' ||
          m.url !== RELEASES_PAGE + '/download/v' + m.version + '/' + m.file) {
        throw new Error('bad-manifest');
      }
      json = { tag_name: 'v' + m.version, body: m.notes,
        assets: [{ name: m.file, size: m.size, digest: 'sha256:' + m.sha256, browser_download_url: m.url }] };
    }
    return normalizeRelease(json, opts.currentVersion, opts);
  } catch (e) {
    return { ok: false, error: e.message || 'network' };
  }
}

/** 流式写入临时文件，校验成功后才替换。 */
async function downloadAsset(url, dest, opts = {}) {
  const expected = String(opts.expectedSha256 || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) return { ok: false, error: 'missing-sha256' };
  const part = dest + '.part';
  let got = 0, total = 0;
  const hash = crypto.createHash('sha256');
  try {
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    const body = chunks(url, {
      session: opts.session, signal: opts.signal, timeoutMs: opts.timeoutMs || 30000,
      accept: 'application/octet-stream',
      onHeaders(headers) { total = Number(headers.get('content-length')) || 0; },
    });
    await pipeline(body, async function* (source) {
      for await (const chunk of source) {
        got += chunk.length;
        if (total && got > total) throw new Error('size-mismatch');
        hash.update(chunk);
        opts.onProgress?.({ got, total });
        yield chunk;
      }
    }, fs.createWriteStream(part));
    if (total && got !== total) throw new Error('size-mismatch');
    const sha256 = hash.digest('hex');
    if (sha256 !== expected) throw new Error('sha256-mismatch');
    await fs.promises.rename(part, dest);
    return { ok: true, path: dest, sha256, size: got };
  } catch (e) {
    await fs.promises.rm(part, { force: true }).catch(() => {});
    return { ok: false, error: e.message || 'download-failed' };
  }
}

/**
 * 复算一个已存在文件的 SHA256（用于"上次下到一半就被关掉"的续用校验）。
 *
 * @param {string} file
 * @returns {string|null} 小写 hex；读不到返回 null
 */
function verifyFile(file) {
  try {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(file));
    return hash.digest('hex');
  } catch { return null; }
}

module.exports = {
  OWNER, REPO, API_LATEST, RELEASES_PAGE,
  parseVersion, compareVersions, pickWindowsAsset, findSha256,
  normalizeRelease, checkLatest, canDownload, downloadAsset, verifyFile,
};
