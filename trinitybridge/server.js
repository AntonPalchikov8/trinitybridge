const express = require('express');
const http = require('http');
const https = require('https');
const socketIo = require('socket.io');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

// Загрузка SSL сертификатов
let httpsOptions = {};
if (process.env.FORCE_HTTPS === 'true') {
    try {
        httpsOptions = {
            key: fs.readFileSync(process.env.HTTPS_KEY || './ssl/private.key'),
            cert: fs.readFileSync(process.env.HTTPS_CERT || './ssl/certificate.crt')
        };
        console.log('✅ SSL сертификаты загружены');
    } catch (error) {
        console.warn('⚠️ Не удалось загрузить SSL сертификаты, используем HTTP');
    }
}

// Создаем сервер в зависимости от настроек
const server = httpsOptions.key && httpsOptions.cert
    ? https.createServer(httpsOptions, app)
    : http.createServer(app);

const io = socketIo(server, {
    cors: {
        origin: process.env.CLIENT_URL || "*",
        methods: ["GET", "POST"]
    },
    // Разрешаем небезопасные соединения для IP-адресов
    allowEIO3: true
});

// Разрешаем CORS для всех источников (для тестирования)
app.use((req, res, next) => {
    const allowedOrigins = process.env.CLIENT_URL ? [process.env.CLIENT_URL] : ['*'];
    const origin = req.headers.origin;

    if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        res.header('Access-Control-Allow-Origin', origin || '*');
    }

    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.header('Access-Control-Allow-Credentials', 'true');

    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// Остальной код сервера остается без изменений...
// [ваш существующий код]

// HTTPS конфигурация (для продакшена)
const httpsOptions = {
    key: process.env.HTTPS_KEY ? fs.readFileSync(process.env.HTTPS_KEY) : null,
    cert: process.env.HTTPS_CERT ? fs.readFileSync(process.env.HTTPS_CERT) : null
};

const server = process.env.NODE_ENV === 'production' && httpsOptions.key
    ? https.createServer(httpsOptions, app)
    : http.createServer(app);

const io = socketIo(server, {
    cors: {
        origin: process.env.CLIENT_URL || "*",
        methods: ["GET", "POST"]
    },
    transports: ['websocket', 'polling']
});

// Redis для масштабирования (опционально)
let pubClient, subClient;
if (process.env.REDIS_URL) {
    pubClient = redis.createClient({ url: process.env.REDIS_URL });
    subClient = pubClient.duplicate();

    Promise.all([pubClient.connect(), subClient.connect()]).then(() => {
        io.adapter(createAdapter(pubClient, subClient));
        console.log('Redis adapter connected');
    });
}

// STUN/TURN серверы
const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
];

// Добавляем TURN серверы если есть в env
if (process.env.TURN_SERVER) {
    iceServers.push({
        urls: process.env.TURN_SERVER,
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL
    });
}

// Статические файлы
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Хранилище комнат
const rooms = new Map();

// API для получения ICE серверов
app.get('/api/ice-servers', (req, res) => {
    res.json({ iceServers });
});

// API для создания комнаты
app.post('/api/rooms', (req, res) => {
    const roomId = uuidv4();
    const room = {
        id: roomId,
        participants: new Set(),
        createdAt: new Date(),
        settings: {
            maxParticipants: req.body.maxParticipants || 50,
            recordingAllowed: req.body.recordingAllowed !== false,
            screenSharingAllowed: req.body.screenSharingAllowed !== false
        }
    };
    rooms.set(roomId, room);
    res.json({ roomId });
});

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    let currentRoom = null;
    let userData = {
        id: socket.id,
        name: `User ${socket.id.substring(0, 6)}`,
        isScreenSharing: false
    };

    socket.on('join-room', (data) => {
        const { roomId, userName } = data;

        if (userName) userData.name = userName;

        const room = rooms.get(roomId);
        if (!room) {
            socket.emit('error', { message: 'Room not found' });
            return;
        }

        if (room.participants.size >= room.settings.maxParticipants) {
            socket.emit('error', { message: 'Room is full' });
            return;
        }

        // Покидаем предыдущую комнату если есть
        if (currentRoom) {
            socket.leave(currentRoom);
            socket.to(currentRoom).emit('user-left', { userId: socket.id });
        }

        currentRoom = roomId;
        room.participants.add(socket.id);
        socket.join(roomId);

        // Отправляем ICE серверы
        socket.emit('ice-servers', { iceServers });

        // Уведомляем других участников
        socket.to(roomId).emit('user-joined', {
            userId: socket.id,
            userData
        });

        // Отправляем список текущих участников
        const participants = Array.from(room.participants)
            .filter(id => id !== socket.id)
            .map(id => ({ userId: id, userData: { name: `User ${id.substring(0, 6)}` } }));

        socket.emit('room-participants', { participants });

        console.log(`User ${socket.id} joined room ${roomId}`);
    });

    socket.on('send-message', (data) => {
        if (currentRoom) {
            socket.to(currentRoom).emit('new-message', {
                userId: socket.id,
                userData,
                message: data.message,
                timestamp: new Date()
            });
        }
    });

    socket.on('toggle-screen-share', (data) => {
        userData.isScreenSharing = data.isSharing;
        if (currentRoom) {
            socket.to(currentRoom).emit('user-screen-share-changed', {
                userId: socket.id,
                isSharing: data.isSharing
            });
        }
    });

    socket.on('change-video-quality', (data) => {
        if (currentRoom) {
            socket.to(currentRoom).emit('user-quality-changed', {
                userId: socket.id,
                quality: data.quality
            });
        }
    });

    // WebRTC signaling
    socket.on('offer', (data) => {
        socket.to(data.target).emit('offer', {
            from: socket.id,
            offer: data.offer,
            userData
        });
    });

    socket.on('answer', (data) => {
        socket.to(data.target).emit('answer', {
            from: socket.id,
            answer: data.answer
        });
    });

    socket.on('ice-candidate', (data) => {
        socket.to(data.target).emit('ice-candidate', {
            from: socket.id,
            candidate: data.candidate
        });
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);

        if (currentRoom) {
            const room = rooms.get(currentRoom);
            if (room) {
                room.participants.delete(socket.id);

                // Удаляем комнату если пустая
                if (room.participants.size === 0) {
                    rooms.delete(currentRoom);
                } else {
                    socket.to(currentRoom).emit('user-left', { userId: socket.id });
                }
            }
        }
    });
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully');
    server.close(() => {
        if (pubClient) pubClient.quit();
        if (subClient) subClient.quit();
        process.exit(0);
    });
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Сервер запущен на порту ${PORT}`);
    console.log(`📡 Доступ по адресу: ${process.env.CLIENT_URL || `http://localhost:${PORT}`}`);
    console.log(`🔐 HTTPS: ${httpsOptions.key ? 'Включен' : 'Выключен'}`);
});