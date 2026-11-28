#!/usr/bin/env bash
# Şeffaf Apartman: starts the local demo environment (runs inside the container).
#   1) Local Solana validator (program preloaded) -> http://localhost:8899
#   2) Web app (Next.js)                          -> http://localhost:3000
#
# To run it from the host:
#   docker exec seffaf-dev bash -l /workspace/scripts/dev.sh
set -e

PROGRAM_ID="GdXMRqP1fFbgaLWX7a9pmXtZJvumWGK6vngRn2B5U9UV"
SO=/workspace/anchor/target/deploy/seffaf_apartman.so

pkill -f solana-test-validator 2>/dev/null || true
pkill -f "next dev" 2>/dev/null || true
sleep 1

if [ ! -f "$SO" ]; then
  echo "Building the program..."
  (cd /workspace/anchor && anchor build)
fi

# Docker port forwarding arrives on the container's network interface, not 127.0.0.1,
# so the validator binds to the container's own IP address.
IP=$(hostname -i | awk '{print $1}')
RPC="http://$IP:8899"

echo "Starting local Solana validator ($RPC)..."
nohup solana-test-validator --reset --quiet \
  --ledger /tmp/test-ledger \
  --bind-address "$IP" \
  --bpf-program "$PROGRAM_ID" "$SO" \
  > /tmp/validator.log 2>&1 &

for i in $(seq 1 60); do
  if solana cluster-version --url "$RPC" >/dev/null 2>&1; then break; fi
  sleep 1
done
solana cluster-version --url "$RPC" >/dev/null && echo "Validator ready."

echo "Starting the web app..."
cd /workspace/app
nohup npx next dev -H 0.0.0.0 -p 3000 > /tmp/next.log 2>&1 &

for i in $(seq 1 90); do
  if curl -s -o /dev/null http://127.0.0.1:3000; then break; fi
  sleep 1
done
echo "Ready: http://localhost:3000"
