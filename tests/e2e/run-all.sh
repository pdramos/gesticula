#!/usr/bin/env bash
# Roda todos os harnesses E2E de segurança contra um relay local na 8770.
# Requer: puppeteer-core + Google Chrome (ver README.md). Uso: bash tests/e2e/run-all.sh
set -u
cd "$(dirname "$0")/../.." || exit 1
if ! node -e "require.resolve('puppeteer-core')" 2>/dev/null; then
  echo "⚠️  puppeteer-core não instalado — rode primeiro:  npm i -D puppeteer-core"
  echo "    (usa o Google Chrome do sistema, NÃO baixa Chromium; o runtime do jogo segue zero-dep.)"
  echo "    Os harnesses ficam versionados como referência/regressão da segurança da vistoria."
  exit 0
fi
PORT=8770 node server.js >/tmp/gest_e2e_srv.log 2>&1 &
SRV=$!; sleep 1.3
trap 'kill $SRV 2>/dev/null' EXIT
export PORT=8770                     # os harnesses de WS puro (sem navegador) leem daqui
export FESTA_BROWSER_PORT=8770       # os de festa no navegador também
fail=0
for h in forge_verify start_race pid_forge_test festa_c_g host_reconnect guest_recon_score revanche_test judge_test flood_test classico_2p host_vaga_reservada host_forge_kill host_reload festa_config festa_browser; do
  out=$(node "tests/e2e/$h.mjs" green 2>&1 | tail -1)   # 'green' é ignorado pelos que não usam
  echo "$h → $out"
  echo "$out" | grep -q "0 fail" || fail=1
done
echo ""
[ $fail -eq 0 ] && echo "✅ todos os E2E de segurança passaram" || echo "❌ algum E2E falhou"
exit $fail
