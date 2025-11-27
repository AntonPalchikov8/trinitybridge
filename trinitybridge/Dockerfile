FROM node:16-alpine

WORKDIR /app

# Устанавливаем системные зависимости
RUN apk add --no-cache \
    ffmpeg \
    redis \
    && rm -rf /var/cache/apk/*

# Копируем package.json и устанавливаем зависимости
COPY package*.json ./
RUN npm ci --only=production

# Копируем исходный код
COPY . .

# Создаем пользователя для безопасности
RUN addgroup -g 1001 -S nodejs
RUN adduser -S nextjs -u 1001
USER nextjs

# Открываем порт
EXPOSE 3000

# Запускаем приложение
CMD ["node", "server.js"]