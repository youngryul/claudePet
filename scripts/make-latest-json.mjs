#!/usr/bin/env node
/**
 * 자동 업데이트용 latest.json 을 릴리스에 실제로 올라간 파일 이름으로 만든다.
 *
 * 앱 이름이 한글(포실이펫)이라 GitHub 가 올린 파일 이름에서 한글을 지운다
 * (포실이펫_0.2.1_x64-setup.exe → _0.2.1_x64-setup.exe). tauri-action 이 로컬 파일 이름으로
 * 만드는 latest.json 은 주소가 맞지 않아 올라가지 않으므로, 릴리스의 실제 자산 목록에서 만든다.
 *
 * 사용: GH_TOKEN=... node scripts/make-latest-json.mjs <tag> <owner/repo> > latest.json
 * 초안 릴리스는 토큰이 있어야 보인다 (공개된 릴리스는 토큰 없이도 된다).
 */

const [tag, repo] = process.argv.slice(2);
const token = process.env.GH_TOKEN;
if (!tag || !repo) {
  console.error("usage: GH_TOKEN=... node scripts/make-latest-json.mjs <tag> <owner/repo>");
  process.exit(1);
}

const api = (path, accept = "application/vnd.github+json") =>
  fetch(`https://api.github.com${path}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Accept: accept, "X-GitHub-Api-Version": "2022-11-28" },
  }).then(async (r) => {
    if (!r.ok) throw new Error(`${path} → ${r.status} ${await r.text()}`);
    return r;
  });

// 초안은 tags/{tag} 로 찾을 수 없어서 목록에서 찾는다
const releases = await (await api(`/repos/${repo}/releases?per_page=30`)).json();
const release = releases.find((r) => r.tag_name === tag);
if (!release) throw new Error(`release ${tag} not found`);

const assets = release.assets;
const find = (suffix) => assets.find((a) => a.name.endsWith(suffix) && !a.name.startsWith("PosiliPet-"));

async function entry(suffix) {
  const file = find(suffix);
  const sig = find(`${suffix}.sig`);
  if (!file || !sig) return null;
  const signature = (await (await api(`/repos/${repo}/releases/assets/${sig.id}`, "application/octet-stream")).text()).trim();
  // 공개 후 주소 (초안의 browser_download_url 은 공개 전에는 열리지 않는다)
  const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(file.name)}`;
  return { url, signature };
}

const mac = await entry(".app.tar.gz");
const msi = await entry(".msi");
const nsis = await entry("-setup.exe");

const platforms = {};
if (mac) {
  for (const key of ["darwin-aarch64", "darwin-x86_64", "darwin-aarch64-app", "darwin-x86_64-app"]) platforms[key] = mac;
}
if (msi) platforms["windows-x86_64-msi"] = msi;
if (nsis) platforms["windows-x86_64-nsis"] = nsis;
// 설치 방식을 모를 때의 기본값 (예전 릴리스와 같이 msi 우선)
if (msi || nsis) platforms["windows-x86_64"] = msi ?? nsis;

if (!mac || !(msi || nsis)) {
  throw new Error(`updater artifacts missing: mac=${!!mac} msi=${!!msi} nsis=${!!nsis}`);
}

const version = tag.replace(/^v/, "");
process.stdout.write(
  `${JSON.stringify({ version, notes: release.name ?? "", pub_date: new Date().toISOString(), platforms }, null, 2)}\n`,
);
