#!/bin/bash

IP_ADDRESS="111.88.142.82"
DOMAIN_NAME="trinitybridge"

echo "🔧 Настройка сервера для IP: $IP_ADDRESS"

# Создаем папки
mkdir -p ssl logs

# Генерируем SSL сертификат
echo "📄 Генерация SSL сертификата..."
openssl genrsa -out ssl/private.key 2048

cat > ssl/openssl.cnf << EOF
[req]
distinguished_name = req_distinguished_name
x509_extensions = v3_req
prompt = no

[req_distinguished_name]
C = RU
ST = Moscow
L = Moscow
O = TrinityBridge
CN = $IP_ADDRESS

[v3_req]
keyUsage = keyEncipherment, dataEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
IP.1 = $IP_ADDRESS
EOF

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout ssl/private.key \
  -out ssl/certificate.crt \
  -config ssl/openssl.cnf

# Создаем .env файл
cat > .env << EOF
NODE_ENV=production
PORT=3000
CLIENT_URL=https://$IP_ADDRESS:3000
FORCE_HTTPS=true
HTTPS_KEY=./ssl/private.key
HTTPS_CERT=./ssl/certificate.crt
REDIS_URL=redis://localhost:6379
USE_PUBLIC_STUN=true
STUN_SERVERS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
MAX_PARTICIPANTS_PER_ROOM=20
MAX_ROOMS=50
LOG_LEVEL=info
ALLOW_INSECURE_CONNECTIONS=true
EOF

echo "✅ Настройка завершена!"
echo "📊 Информация:"
echo "   IP: https://$IP_ADDRESS:3000"
echo "   SSL: Самоподписанный сертификат"
echo "   WebRTC: Публичные STUN серверы"

# Даем права на выполнение
chmod +x setup-ip.sh