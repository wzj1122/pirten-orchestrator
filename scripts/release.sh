#!/usr/bin/env bash
# 一键发布：构建全部安装包 → 提交并推送代码 → 创建 GitHub Release 并上传安装包
#
# 用法：
#   scripts/release.sh [版本号] [选项]
#
# 选项：
#   --notes "更新说明"   Release 说明（默认取自最近一次提交信息）
#   --skip-build         跳过构建，直接使用 dist/ 里已有的安装包
#   --no-push            不提交/推送代码，只处理 Release
#   --draft              创建为草稿 Release（不对外可见，需要在网页确认发布）
#   -h, --help           显示帮助
#
# 版本号用 semver，例如 0.1.1-beta.1（不能含下划线）；带 -beta 之类后缀会自动标为预发布。
#
# 示例：
#   scripts/release.sh 0.12.0 --notes "修复账号池冷却时间"
#   scripts/release.sh --skip-build          # 重新上传当前版本
#
# 依赖：node、pnpm、git、curl、podman（用于 Windows 安装版 / 便携版和 rpm）
# 认证：读取 ~/.git-credentials 中的 github.com 凭据，或环境变量 GITHUB_TOKEN。
set -euo pipefail

REPO="wzj1122/pirten-orchestrator"
WINE_IMAGE="docker.io/electronuserland/builder:wine"
cd "$(dirname "$0")/.."

VERSION="" NOTES="" SKIP_BUILD=0 NO_PUSH=0 DRAFT=false
while [ $# -gt 0 ]; do
  case "$1" in
    --notes) NOTES="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --no-push) NO_PUSH=1; shift ;;
    --draft) DRAFT=true; shift ;;
    -h|--help) sed -n "2,22p" "$0"; exit 0 ;;
    -*) echo "未知选项：$1" >&2; exit 1 ;;
    *) VERSION="$1"; shift ;;
  esac
done

# ---- 认证 ----
TOKEN="${GITHUB_TOKEN:-}"
if [ -z "$TOKEN" ] && [ -f "$HOME/.git-credentials" ]; then
  TOKEN=$(grep 'github.com' "$HOME/.git-credentials" | head -1 | sed -E 's#https://[^:]+:([^@]+)@.*#\1#')
fi
[ -n "$TOKEN" ] || { echo "找不到 GitHub 凭据（~/.git-credentials 或 GITHUB_TOKEN）" >&2; exit 1; }
api() { curl -sS -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" "$@"; }

# ---- 版本号 ----
if [ -n "$VERSION" ]; then
  VERSION="${VERSION#v}"
  node -e "const f='package.json',p=require('./'+f);p.version='$VERSION';require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
fi
VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
case "$VERSION" in *-*) PRERELEASE=true ;; *) PRERELEASE=false ;; esac  # 带 -beta 等后缀的版本标记为预发布
echo "==> 发布 $TAG"

# ---- 构建 ----
if [ "$SKIP_BUILD" -eq 0 ]; then
  rm -rf dist
  pnpm run build
  echo "==> 本机构建 Linux (AppImage/deb/tar.gz) 与 Windows zip"
  npx electron-builder --linux AppImage deb tar.gz --win zip --x64
  echo "==> 容器构建 Windows 安装版/便携版与 rpm（需要 wine）"
  podman run --rm -v "$PWD":/project:Z -w /project "$WINE_IMAGE" \
    npx electron-builder --win nsis portable --linux rpm --x64
  # 整理：去空格、清理中间文件、生成校验和
  rm -rf dist/*-unpacked dist/.icon-ico dist/builder-debug.yml dist/*.blockmap
  (cd dist && for f in Pirten\ Orchestrator-*; do mv "$f" "${f// /-}"; done)
fi
cd dist
rm -f SHA256SUMS.txt
sha256sum Pirten-* > SHA256SUMS.txt
ASSETS=(Pirten-* SHA256SUMS.txt)
cd ..
echo "==> 安装包："; ls -lh dist | tail -n +2

# ---- 提交并推送代码 ----
if [ "$NO_PUSH" -eq 0 ]; then
  git add -A
  git diff --cached --quiet || git commit -m "Release $TAG${NOTES:+: $NOTES}"
  GIT_TERMINAL_PROMPT=0 git push origin HEAD
fi
[ -n "$NOTES" ] || NOTES=$(git log -1 --pretty=%s)

# ---- 创建 Release（同名 tag 已存在则先删除重建）----
OLD=$(api "https://api.github.com/repos/$REPO/releases/tags/$TAG" | node -pe "try{JSON.parse(require('fs').readFileSync(0)).id||''}catch(e){''}")
if [ -n "$OLD" ]; then
  echo "==> 删除已有 Release $TAG"
  api -X DELETE "https://api.github.com/repos/$REPO/releases/$OLD" -o /dev/null
  api -X DELETE "https://api.github.com/repos/$REPO/git/refs/tags/$TAG" -o /dev/null || true
fi
BODY=$(node -e "console.log(JSON.stringify({tag_name:'$TAG',target_commitish:'main',name:'Pirten Orchestrator $TAG',body:process.argv[1]+'\n\n校验：SHA256SUMS.txt。Windows 安装包未签名，首次运行可能出现 SmartScreen 提示。',draft:$DRAFT,prerelease:$PRERELEASE}))" "$NOTES")
RID=$(api -X POST "https://api.github.com/repos/$REPO/releases" -d "$BODY" | node -pe "const r=JSON.parse(require('fs').readFileSync(0));if(!r.id){console.error(JSON.stringify(r));process.exit(1)}r.id")
echo "==> Release id=$RID，开始上传"
for f in "${ASSETS[@]}"; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/octet-stream" --data-binary @"dist/$f" \
    "https://uploads.github.com/repos/$REPO/releases/$RID/assets?name=$f")
  echo "  $f -> HTTP $code"
  [ "$code" = 201 ] || { echo "上传失败：$f" >&2; exit 1; }
done
echo "==> 完成：https://github.com/$REPO/releases/tag/$TAG"
