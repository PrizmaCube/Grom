#!/bin/sh
set -e
mkdir -p /app/данные
# Том на Timeweb пустой после первого монтирования — подкладываем счёт из образа.
if [ ! -s /app/данные/демо-счёт.json ] && [ -s /app/seed/демо-счёт.json ]; then
  cp /app/seed/демо-счёт.json /app/данные/демо-счёт.json
fi
exec node server.js
