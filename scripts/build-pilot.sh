#!/usr/bin/env bash
set -euo pipefail

backend_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
frontend_dir="$(mktemp -d)"
frontend_commit=b5e3dd2fab5e0e0167408cda155e1a6c1cd67f03

cd "$backend_dir"
npm ci --include=dev --no-audit --no-fund
git -C "$frontend_dir" init --quiet
git -C "$frontend_dir" fetch --depth 1 https://github.com/elstunk/ltg-frontend.git "$frontend_commit"
git -C "$frontend_dir" checkout --quiet --detach FETCH_HEAD
test "$(git -C "$frontend_dir" rev-parse HEAD)" = "$frontend_commit"
cd "$frontend_dir"
npm ci --include=dev --no-audit --no-fund
VITE_API_URL=/ npm run build -- --outDir "$backend_dir/.pilot-dist"
