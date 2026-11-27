#!/usr/bin/env bash
# Şeffaf Apartman: yerel demo ortamını başlatır (container içinde çalışır).
#   1) Yerel Solana ağı (kontrat yüklü)  -> http://localhost:8899
#   2) Arayüz (Next.js)                   -> http://localhost:3000
#
# Windows'tan çalıştırmak için:
#   docker exec seffaf-dev bash -l /workspace/scripts/dev.sh
set -e

PROGRAM_ID="GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV"
SO=/workspace/anchor/target/deploy/seffaf_apartman.so

pkill -f solana-test-validator 2>/dev/null || true
pkill -f "next dev" 2>/dev/null || true
sleep 1

if [ ! -f "$SO" ]; then
  echo "Kontrat derleniyor..."
  (cd /workspace/anchor && anchor build)
fi

# Docker port yönlendirmesi container'ın ağ arayüzüne gelir; 127.0.0.1'e değil.
# Bu yüzden ağ, container'ın kendi IP adresine bağlanır.
IP=$(hostname -i | awk '{print $1}')
RPC="http://$IP:8899"

echo "Yerel Solana ağı başlatılıyor ($RPC)..."
nohup solana-test-validator --reset --quiet \
  --ledger /tmp/test-ledger \
  --bind-address "$IP" \
  --bpf-program "$PROGRAM_ID" "$SO" \
  > /tmp/validator.log 2>&1 &

for i in $(seq 1 60); do
  if solana cluster-version --url "$RPC" >/dev/null 2>&1; then break; fi
  sleep 1
done
solana cluster-version --url "$RPC" >/dev/null && echo "Solana ağı hazır."

echo "Arayüz başlatılıyor..."
cd /workspace/app
nohup npx next dev -H 0.0.0.0 -p 3000 > /tmp/next.log 2>&1 &

for i in $(seq 1 90); do
  if curl -s -o /dev/null http://127.0.0.1:3000; then break; fi
  sleep 1
done
echo "Hazır: http://localhost:3000"
