#!/usr/bin/env bash
# Применяет на сервере новый Caddyfile. Выкладка (GitHub Action) только кладёт его рядом, сама ничего не применяет.
# Запуск на сервере: bash /opt/buildos-deploy/update-caddy.sh
# Показывает отличия, проверяет файл, спрашивает подтверждение, сохраняет копию; если Caddy не перечитал файл — возвращает прежний.
set -euo pipefail

NEW="$(cd "$(dirname "$0")" && pwd)/Caddyfile"
CUR=/etc/caddy/Caddyfile
SITE="https://${DOMAIN:-conmax.ge}"

[ -f "$NEW" ] || { echo "Нет файла $NEW — сначала выложите изменения (push в main) и дождитесь окончания Deploy."; exit 1; }

check() {
  echo "==> Проверка $SITE"
  local code
  code="$(curl -s -o /dev/null --max-time 20 -w '%{http_code}' "$SITE/" || true)"
  echo "  сайт: $code (нужно 200)"
  [ "$code" = 200 ] || return 1
  code="$(curl -s -o /dev/null --max-time 20 -w '%{http_code}' -X POST "$SITE/mcp" || true)"
  echo "  POST /mcp: $code (нужно 401: без ключа нельзя)"
  [ "$code" = 401 ] || return 1
  if curl -s --max-time 20 "$SITE/.well-known/oauth-protected-resource/mcp" | grep -q "\"resource\":\"$SITE/mcp\""; then
    echo "  описание входа: есть"
  else
    echo "  описание входа: НЕТ"
    return 1
  fi
}

if sudo cmp -s "$CUR" "$NEW"; then
  echo "Caddyfile уже такой же."
  check || { echo "Файл совпадает, но проверка не прошла. Возможно, он ещё не применён: sudo systemctl reload caddy"; exit 1; }
  exit 0
fi

echo "==> Отличия («-» будет удалено, «+» добавлено)"
sudo diff -u "$CUR" "$NEW" || true
echo
echo "==> Проверка нового файла"
caddy validate --config "$NEW" --adapter caddyfile
echo
echo "Если среди строк с «-» есть настройки, сделанные на сервере вручную, ответьте n и перенесите их в deploy/Caddyfile."
read -r -p "Применить? [y/N] " answer
case "$answer" in y | Y | yes) ;; *) echo "Ничего не изменено."; exit 0 ;; esac

BAK="$CUR.bak-$(date +%Y%m%d-%H%M%S)"
sudo cp -p "$CUR" "$BAK"
echo "Прежний файл: $BAK"
sudo install -m 644 "$NEW" "$CUR"
if ! sudo systemctl reload caddy; then
  echo "Caddy не перечитал файл — возвращаю прежний."
  sudo cp -p "$BAK" "$CUR"
  sudo systemctl reload caddy || true
  exit 1
fi
sleep 2

if check; then
  echo "Готово."
else
  echo
  echo "Проверка не прошла. Вернуть прежний файл:"
  echo "  sudo cp -p $BAK $CUR && sudo systemctl reload caddy"
  exit 1
fi
