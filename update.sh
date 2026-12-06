#!/usr/bin/env bash
# Update the dashboard on the server: pull the latest code, rebuild and restart
# every container, then check the API through the web container.
#
#   ./update.sh
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo ".env is missing: copy .env.example to .env and fill it in." >&2
  exit 1
fi

# Pull, then start over from the pulled copy of this script, so a change to the
# update steps themselves applies straight away.
if [ -z "${UPDATE_PULLED_FROM:-}" ]; then
  echo "==> Pulling the latest code"
  before=$(git rev-parse HEAD)
  git pull --ff-only
  UPDATE_PULLED_FROM=$before exec bash "./$(basename "$0")" "$@"
fi
git log --oneline "$UPDATE_PULLED_FROM"..HEAD

# Always rebuild, even with nothing new: it also repairs a half-finished update.
echo "==> Building and restarting the containers"
docker compose up -d --build --remove-orphans

# Settings in .env that .env.example no longer has were renamed or removed.
unused=$(comm -23 <(grep -oE '^[A-Z_]+' .env | sort -u) <(grep -oE '^[A-Z_]+' .env.example | sort -u) | xargs)
if [ -n "$unused" ]; then
  echo "Note: .env sets $unused, which the code no longer reads (see .env.example)."
fi

echo "==> Checking the API"
address=$(docker compose port web 80 | head -n 1)
address=${address/0.0.0.0/127.0.0.1}
address=${address/\[::\]/127.0.0.1}
api="http://$address/api"
# With WEB_SCHEME=https the http request is redirected to https (-L), and the
# certificate names the server, not 127.0.0.1 (-k).
for _ in $(seq 30); do
  curl -fsSLk -o /dev/null "$api/health" 2>/dev/null && break
  sleep 1
done
failed=0
for endpoint in health config live power voltage 'energy?period=hour' 'energy?period=day' minimum sessions; do
  if curl -fsSLk -o /dev/null "$api/$endpoint"; then
    echo "  ok    /api/$endpoint"
  else
    echo "  FAIL  /api/$endpoint"
    failed=1
  fi
done

docker compose ps
if [ "$failed" = 1 ]; then
  echo "Something is wrong: see 'docker compose logs api web'." >&2
  exit 1
fi
echo "Up to date: $(git log -1 --format='%h %s')"
