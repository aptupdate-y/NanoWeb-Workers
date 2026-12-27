#!/bin/sh
set -eu
cd "$(dirname "$0")"
command -v node >/dev/null && command -v npm >/dev/null || { echo '请先安装 Node.js 24 LTS（含 npm）。' >&2; exit 1; }
node -e "const [m,n]=process.versions.node.split('.').map(Number);if(!(m>=24||m===22&&n>=19))process.exit(1)" || { echo '当前 Node.js 版本过低，请安装 Node.js 24 LTS 再试。' >&2; exit 1; }
npm ci --no-audit --no-fund
npm test
npm run deploy -- "$@"
