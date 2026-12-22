#!/usr/bin/env bash
# Запуск сайта N17 с ИИ-чатом — на своём компьютере или прямо на сервере.
#
#   ./run.sh          — порт 8080
#   ./run.sh 3000     — другой порт
#
# Сам ставит зависимости при первом запуске, проверяет ключ нейросети и показывает адреса,
# по которым сайт открывается с этого компьютера и с других устройств в сети. Остановить — Ctrl+C.
set -euo pipefail
cd "$(dirname "$0")"
PORT="${1:-${PORT:-8080}}"

command -v node >/dev/null || { echo "✗ Нет Node.js — установите версию 20 или новее: https://nodejs.org"; exit 1; }
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
if (( NODE_MAJOR < 20 )); then
  echo "✗ Node.js $(node -v) — нужен 20 или новее (SDK нейросети на 18 не поддерживается)."
  echo "  Обновить (Ubuntu/Debian, под root):  npm install -g n && n 22 && hash -r"
  exit 1
fi

if [[ ! -d node_modules/@anthropic-ai/sdk ]]; then
  echo "→ Первый запуск: ставлю зависимости"
  npm install --omit=dev --no-audit --no-fund --silent
fi
# пересборка — только если есть исходники и сборщик (на сервере сайт уже собран)
if [[ -d node_modules/esbuild && -f src/js/main.js ]]; then npm run build --silent; fi

if [[ ! -f .env ]] || ! grep -q '^ANTHROPIC_API_KEY=.\+' .env; then
  echo "⚠ Ключа нейросети нет: сайт заработает, чат — нет."
  echo "  Создайте .env по образцу .env.example и вставьте ключ после ANTHROPIC_API_KEY="
fi

# адрес в локальной сети (macOS и Linux)
IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)
echo "→ Сайт: http://localhost:$PORT"
[[ -n "$IP" ]] && echo "  с других устройств в сети: http://$IP:$PORT"
echo "  остановить — Ctrl+C"

# на Mac не даём уснуть, пока сайт работает
if command -v caffeinate >/dev/null; then
  PORT="$PORT" exec caffeinate -i node server/index.mjs
else
  PORT="$PORT" exec node server/index.mjs
fi
