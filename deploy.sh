#!/usr/bin/env bash
# Выкладка сайта N17 с ИИ-чатом на сервер одной командой (запускать на своём компьютере, из папки проекта).
#
#   ./deploy.sh user@адрес-сервера            — папка на сервере ~/n17, порт 8080
#   ./deploy.sh user@адрес-сервера /var/www/n17 3000
#
# Что делает: собирает свежий n17-deploy.zip → загружает на сервер вместе с .env (ключ нейросети)
# → распаковывает поверх старой версии (.env на сервере не трогается, если локального нет)
# → npm install → запускает или перезапускает через pm2 → проверяет /api/health.
# На сервере нужен Node.js 20+ и unzip. Повторный запуск = обновление сайта.
set -euo pipefail

HOST="${1:-}"
DIR="${2:-n17}"
PORT="${3:-8080}"
if [[ -z "$HOST" ]]; then
  echo "Использование: ./deploy.sh user@адрес-сервера [папка на сервере] [порт]"
  exit 1
fi

cd "$(dirname "$0")"
ZIP=n17-deploy.zip

echo "→ Собираю сайт и архив"
if [[ -d node_modules/esbuild ]]; then npm run build --silent; fi
rm -f "$ZIP"
zip -rq -X "$ZIP" public server src package.json package-lock.json .env.example DEPLOY.md run.sh -x "*.DS_Store" -x ".env"
echo "  $(du -h "$ZIP" | cut -f1)"

echo "→ Загружаю на $HOST:$DIR"
ssh "$HOST" "mkdir -p '$DIR'"
scp -q "$ZIP" "$HOST:$DIR/$ZIP"
if [[ -f .env ]]; then
  scp -q .env "$HOST:$DIR/.env"
  ssh "$HOST" "chmod 600 '$DIR/.env'"
  echo "  ключ нейросети (.env) загружен"
else
  echo "  локального .env нет — на сервере останется прежний (или создайте его по .env.example)"
fi

echo "→ Устанавливаю и запускаю на сервере"
ssh "$HOST" "DIR='$DIR' PORT='$PORT' bash -s" <<'REMOTE'
set -euo pipefail
cd "$DIR"
command -v node >/dev/null || { echo "  ✗ На сервере нет Node.js — установите версию 20 или новее"; exit 1; }
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
if (( NODE_MAJOR < 20 )); then
  echo "✗ Node.js $(node -v) — нужен 20 или новее (SDK нейросети на 18 не поддерживается)."
  echo "  Обновить (Ubuntu/Debian, под root):  npm install -g n && n 22 && hash -r"
  exit 1
fi
command -v unzip >/dev/null || { echo "  ✗ Нет unzip — установите: sudo apt install unzip"; exit 1; }

unzip -oq n17-deploy.zip && rm -f n17-deploy.zip
npm install --omit=dev --no-audit --no-fund --silent

if ! command -v pm2 >/dev/null; then
  echo "  ставлю pm2"
  npm install -g pm2 --silent 2>/dev/null || sudo npm install -g pm2 --silent
fi
if pm2 describe n17 >/dev/null 2>&1; then
  PORT="$PORT" pm2 restart n17 --update-env >/dev/null
else
  PORT="$PORT" pm2 start server/index.mjs --name n17 >/dev/null
fi
pm2 save >/dev/null

sleep 2
HEALTH=$(curl -s "http://localhost:$PORT/api/health" || true)
echo "  ответ сервера: ${HEALTH:-нет ответа}"
if [[ "$HEALTH" == *'"ai":true'* ]]; then
  echo "  ✓ сайт и нейросеть работают"
elif [[ -n "$HEALTH" ]]; then
  echo "  ⚠ сайт работает, но ключа нейросети нет — положите .env с ANTHROPIC_API_KEY в $(pwd)"
else
  echo "  ✗ сервер не ответил — смотрите: pm2 logs n17"; exit 1
fi
REMOTE

echo "✓ Готово: http://${HOST#*@}:$PORT"
echo "  Чтобы сайт поднимался после перезагрузки сервера, один раз выполните на сервере: pm2 startup"
