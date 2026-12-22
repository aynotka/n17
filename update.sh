#!/usr/bin/env bash
# Обновление сайта N17 на сервере: распаковывает n17-update.zip в папку сайта и перезапускает его.
# Запуск на сервере:  bash ~/update.sh   (архив n17-update.zip должен лежать в домашней папке)
set -e
DIR="${1:-$HOME/n17}"
cd "$DIR"
unzip -oq "$HOME/n17-update.zip"
if command -v pm2 >/dev/null && pm2 describe n17 >/dev/null 2>&1; then pm2 restart n17 >/dev/null; echo "✓ перезапущено через pm2"; else echo "⚠ pm2 не найден — перезапустите сайт вручную (./run.sh)"; fi
sleep 2
for u in demo.mp4 presentation/ presentation/N17-presentation.pdf api/health; do
  printf '%-36s %s\n' "/$u" "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:${PORT:-8080}/$u")"
done
