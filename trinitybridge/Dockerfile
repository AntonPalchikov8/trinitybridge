FROM node:18-alpine

WORKDIR /app

# Установка зависимостей системы
RUN apk add --no-cache \
    ffmpeg \
    curl

# Копирование package файлов
COPY package*.json ./

# Установка Node.js зависимостей
RUN npm ci --only=production

# Копирование исходного кода
COPY . .

# Создание директорий для файлов
RUN mkdir -p uploads converted

# Настройка прав
RUN chown -R node:node /app
USER node

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD curl -f http://localhost:3000/health || exit 1

EXPOSE 3000

CMD ["node", "server.js"]