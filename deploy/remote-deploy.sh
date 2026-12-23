#!/bin/sh
# Runs on the server, from the project directory. Creates .env with fresh secrets on the first run,
# then builds and (re)starts the stack and waits until the site answers.
set -eu
cd "$(dirname "$0")/.."

COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod.yml"

if [ ! -f .env ]; then
  : "${SITE_ADDRESS:?SITE_ADDRESS is required on the first deploy}"
  umask 077
  {
    echo "BROKER_TOKEN=$(openssl rand -hex 32)"
    echo "CHANNELS_TOKEN=$(openssl rand -hex 32)"
    echo "SESSION_SECRET=$(openssl rand -hex 32)"
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)"
    echo "OWNER_EMAIL=${OWNER_EMAIL:-owner@agentfactory.test}"
    echo "OWNER_PASSWORD=$(openssl rand -hex 12)"
    echo "SITE_ADDRESS=$SITE_ADDRESS"
    echo "ANTHROPIC_API_KEY="
    echo "ANTHROPIC_OAUTH_TOKEN="
    echo "GEMINI_API_KEY="
    echo "GROQ_API_KEY="
  } > .env
  echo "Created .env with fresh secrets"
fi

if ! grep -q '^CHANNELS_TOKEN=.\+' .env; then
  sed -i '/^CHANNELS_TOKEN=/d' .env
  echo "CHANNELS_TOKEN=$(openssl rand -hex 32)" >> .env
fi

# Best-effort swap safety net (4 GiB) when the deploy user has root or passwordless sudo.
# Never fails the deploy if sudo is unavailable or swap is already enabled.
ensure_swap() {
  if [ -r /proc/swaps ] && [ "$(wc -l < /proc/swaps)" -gt 1 ]; then
    return 0
  fi
  free_kb=$(df -Pk / | awk 'NR==2 {print $4}')
  if [ "${free_kb:-0}" -lt 15728640 ]; then
    echo "Skipping swap setup: less than 15 GiB free on /"
    return 0
  fi
  RUN_ROOT=""
  if [ "$(id -u)" -eq 0 ]; then
    RUN_ROOT=""
  elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    RUN_ROOT="sudo -n"
  else
    echo "Skipping swap setup: deploy user has no passwordless sudo"
    return 0
  fi
  if [ ! -f /swapfile ]; then
    $RUN_ROOT fallocate -l 4G /swapfile 2>/dev/null || $RUN_ROOT dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none
    $RUN_ROOT chmod 600 /swapfile
    $RUN_ROOT mkswap /swapfile >/dev/null
  fi
  $RUN_ROOT swapon /swapfile >/dev/null 2>&1 || true
  if ! grep -q '^/swapfile ' /etc/fstab 2>/dev/null; then
    echo '/swapfile none swap sw 0 0' | $RUN_ROOT tee -a /etc/fstab >/dev/null
  fi
  $RUN_ROOT sysctl -w vm.swappiness=10 >/dev/null 2>&1 || true
  echo "Swap safety net enabled (4 GiB, swappiness=10)"
}
ensure_swap || echo "Swap setup skipped (non-fatal)"

$COMPOSE up -d --build --remove-orphans

i=0
until $COMPOSE exec -T web wget -qO- http://127.0.0.1:8080/login >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    $COMPOSE ps
    $COMPOSE logs --tail 50
    echo "Stack did not become healthy" >&2
    exit 1
  fi
  sleep 2
done

docker image prune -f >/dev/null
docker builder prune -f --filter "until=168h" >/dev/null 2>&1 || true
echo "--- Memory snapshot ---"
free -h || true
echo "--- Top memory processes ---"
ps -eo pid,user,%cpu,%mem,rss,comm --sort=-rss | head -n 12 || true
echo "--- Listening TCP ports ---"
ss -tlnp 2>/dev/null || netstat -tlnp 2>/dev/null || true
echo "--- Host orphan check (advisory only) ---"
ps -eo pid,user,%mem,rss,args | grep -E 'firefox|openclaw/dist/index\.js' | grep -v grep | head -n 10 || echo "None found"
$COMPOSE ps
echo "Deploy OK"
