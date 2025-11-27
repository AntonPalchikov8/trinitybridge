const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({
  server,
  clientTracking: true,
  perMessageDeflate: false
});

// Хранилище комнат и пользователей
const rooms = new Map();

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// WebSocket для видеозвонка с комнатами
wss.on('connection', (ws, req) => {
  console.log('✅ Новое WebSocket соединение');

  let currentRoom = null;
  let userData = null;

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      console.log('📨 Получено сообщение:', data.type);

      switch (data.type) {
        case 'create-room':
          // Создание новой комнаты
          const newRoomId = generateRoomId();
          const roomName = data.roomName || `Комната ${newRoomId}`;

          rooms.set(newRoomId, {
            id: newRoomId,
            name: roomName,
            creator: data.userName,
            participants: new Map(),
            createdAt: new Date()
          });

          console.log(`✅ Комната создана: ${roomName} (${newRoomId})`);

          ws.send(JSON.stringify({
            type: 'room-created',
            roomId: newRoomId,
            roomName: roomName
          }));
          break;

        case 'join-room':
          // Присоединение к комнате
          if (!rooms.has(data.roomId)) {
            ws.send(JSON.stringify({
              type: 'error',
              message: 'Комната не найдена'
            }));
            return;
          }

          currentRoom = data.roomId;
          userData = {
            id: generateUserId(),
            name: data.userName || 'Участник',
            ws: ws,
            videoEnabled: true,
            audioEnabled: true
          };

          const room = rooms.get(currentRoom);
          room.participants.set(userData.id, userData);

          console.log(`✅ Пользователь ${userData.name} присоединился к комнате ${currentRoom}`);

          // Уведомляем всех в комнате о новом участнике
          broadcastToRoom(currentRoom, {
            type: 'user-joined',
            user: {
              id: userData.id,
              name: userData.name
            },
            participants: getRoomParticipants(currentRoom)
          }, userData.id);

          // Отправляем текущему пользователю информацию о комнате
          ws.send(JSON.stringify({
            type: 'room-joined',
            roomId: currentRoom,
            roomName: room.name,
            yourId: userData.id,
            participants: getRoomParticipants(currentRoom).filter(p => p.id !== userData.id),
            isCreator: room.creator === userData.name
          }));
          break;

        case 'list-rooms':
          // Список доступных комнат
          const activeRooms = Array.from(rooms.entries())
            .filter(([id, room]) => room.participants.size > 0)
            .map(([id, room]) => ({
              id: room.id,
              name: room.name,
              participants: room.participants.size,
              creator: room.creator
            }));

          ws.send(JSON.stringify({
            type: 'rooms-list',
            rooms: activeRooms
          }));
          break;

        case 'leave-room':
          // Выход из комнаты
          if (currentRoom && userData) {
            leaveRoom(currentRoom, userData.id);
            currentRoom = null;
            userData = null;
          }
          break;

        case 'webrtc-offer':
          // Обработка WebRTC offer
          if (data.targetUserId && rooms.has(currentRoom)) {
            const targetUser = rooms.get(currentRoom).participants.get(data.targetUserId);
            if (targetUser && targetUser.ws.readyState === WebSocket.OPEN) {
              targetUser.ws.send(JSON.stringify({
                type: 'webrtc-offer',
                offer: data.offer,
                senderId: userData.id
              }));
            }
          }
          break;

        case 'webrtc-answer':
          // Обработка WebRTC answer
          if (data.targetUserId && rooms.has(currentRoom)) {
            const targetUser = rooms.get(currentRoom).participants.get(data.targetUserId);
            if (targetUser && targetUser.ws.readyState === WebSocket.OPEN) {
              targetUser.ws.send(JSON.stringify({
                type: 'webrtc-answer',
                answer: data.answer,
                senderId: userData.id
              }));
            }
          }
          break;

        case 'ice-candidate':
          // Обработка ICE candidate
          if (data.targetUserId && rooms.has(currentRoom)) {
            const targetUser = rooms.get(currentRoom).participants.get(data.targetUserId);
            if (targetUser && targetUser.ws.readyState === WebSocket.OPEN) {
              targetUser.ws.send(JSON.stringify({
                type: 'ice-candidate',
                candidate: data.candidate,
                senderId: userData.id
              }));
            }
          }
          break;

        case 'chat-message':
          // Пересылаем сообщение чата всем в комнате
          if (currentRoom) {
            broadcastToRoom(currentRoom, {
              type: 'chat-message',
              message: data.message,
              user: {
                id: userData.id,
                name: userData.name
              },
              timestamp: new Date().toISOString()
            });
          }
          break;

        case 'media-state':
          // Пересылаем состояние медиа всем в комнате
          if (currentRoom && userData) {
            // Обновляем состояние пользователя
            userData.videoEnabled = data.videoEnabled;
            userData.audioEnabled = data.audioEnabled;

            broadcastToRoom(currentRoom, {
              type: 'media-state',
              userId: userData.id,
              videoEnabled: data.videoEnabled,
              audioEnabled: data.audioEnabled
            }, userData.id);
          }
          break;

        case 'screen-share':
          // Уведомление о начале демонстрации экрана
          if (currentRoom) {
            broadcastToRoom(currentRoom, {
              type: 'screen-share',
              senderId: userData.id
            }, userData.id);
          }
          break;

        case 'stop-screen-share':
          // Уведомление об остановке демонстрации экрана
          if (currentRoom) {
            broadcastToRoom(currentRoom, {
              type: 'stop-screen-share',
              senderId: userData.id
            }, userData.id);
          }
          break;

        case 'start-record':
          // Уведомление о начале записи
          if (currentRoom) {
            broadcastToRoom(currentRoom, {
              type: 'start-record',
              senderId: userData.id
            }, userData.id);
          }
          break;

        case 'stop-record':
          // Уведомление об остановке записи
          if (currentRoom) {
            broadcastToRoom(currentRoom, {
              type: 'stop-record',
              senderId: userData.id
            }, userData.id);
          }
          break;

        default:
          console.log('❌ Неизвестный тип сообщения:', data.type);
      }
    } catch (error) {
      console.error('❌ Ошибка обработки WebSocket сообщения:', error);
      ws.send(JSON.stringify({
        type: 'error',
        message: 'Ошибка обработки сообщения'
      }));
    }
  });

  ws.on('close', () => {
    console.log('🔌 WebSocket соединение закрыто');
    if (currentRoom && userData) {
      leaveRoom(currentRoom, userData.id);
    }
  });

  ws.on('error', (error) => {
    console.error('❌ WebSocket ошибка:', error);
  });
});

function leaveRoom(roomId, userId) {
  if (rooms.has(roomId)) {
    const room = rooms.get(roomId);
    const user = room.participants.get(userId);

    if (user) {
      room.participants.delete(userId);
      console.log(`🔌 Пользователь ${user.name} покинул комнату ${roomId}`);

      // Уведомляем остальных о выходе пользователя
      broadcastToRoom(roomId, {
        type: 'user-left',
        userId: userId,
        participants: getRoomParticipants(roomId)
      });

      // Удаляем пустую комнату через некоторое время
      if (room.participants.size === 0) {
        setTimeout(() => {
          if (rooms.has(roomId) && rooms.get(roomId).participants.size === 0) {
            rooms.delete(roomId);
            console.log(`🗑️ Комната ${roomId} удалена (нет участников)`);
          }
        }, 300000); // 5 минут
      }
    }
  }
}

function broadcastToRoom(roomId, message, excludeUserId = null) {
  if (rooms.has(roomId)) {
    const room = rooms.get(roomId);
    let sentCount = 0;

    room.participants.forEach((user, userId) => {
      if (userId !== excludeUserId && user.ws.readyState === WebSocket.OPEN) {
        user.ws.send(JSON.stringify(message));
        sentCount++;
      }
    });

    console.log(`📢 Сообщение ${message.type} отправлено ${sentCount} пользователям в комнате ${roomId}`);
  }
}

function getRoomParticipants(roomId) {
  if (rooms.has(roomId)) {
    return Array.from(rooms.get(roomId).participants.values()).map(user => ({
      id: user.id,
      name: user.name,
      videoEnabled: user.videoEnabled,
      audioEnabled: user.audioEnabled
    }));
  }
  return [];
}

function generateRoomId() {
  return Math.random().toString(36).substr(2, 8).toUpperCase();
}

function generateUserId() {
  return Math.random().toString(36).substr(2, 9);
}

// API для получения списка комнат
app.get('/api/rooms', (req, res) => {
  try {
    const activeRooms = Array.from(rooms.entries())
      .filter(([id, room]) => room.participants.size > 0)
      .map(([id, room]) => ({
        id: room.id,
        name: room.name,
        participants: room.participants.size,
        creator: room.creator,
        createdAt: room.createdAt
      }));

    res.json({
      success: true,
      rooms: activeRooms,
      total: activeRooms.length
    });
  } catch (error) {
    console.error('❌ Ошибка получения списка комнат:', error);
    res.status(500).json({
      success: false,
      error: 'Ошибка сервера'
    });
  }
});

// API для получения информации о комнате
app.get('/api/rooms/:roomId', (req, res) => {
  try {
    const roomId = req.params.roomId;

    if (!rooms.has(roomId)) {
      return res.status(404).json({
        success: false,
        error: 'Комната не найдена'
      });
    }

    const room = rooms.get(roomId);
    const participants = getRoomParticipants(roomId);

    res.json({
      success: true,
      room: {
        id: room.id,
        name: room.name,
        creator: room.creator,
        createdAt: room.createdAt,
        participants: participants,
        participantsCount: participants.length
      }
    });
  } catch (error) {
    console.error('❌ Ошибка получения информации о комнате:', error);
    res.status(500).json({
      success: false,
      error: 'Ошибка сервера'
    });
  }
});

// API для очистки пустых комнат
app.delete('/api/rooms/cleanup', (req, res) => {
  try {
    let cleanedCount = 0;
    const now = new Date();

    rooms.forEach((room, roomId) => {
      if (room.participants.size === 0) {
        // Удаляем комнаты старше 1 часа
        const roomAge = now - room.createdAt;
        if (roomAge > 3600000) { // 1 час
          rooms.delete(roomId);
          cleanedCount++;
          console.log(`🧹 Удалена старая комната: ${roomId}`);
        }
      }
    });

    res.json({
      success: true,
      message: `Удалено ${cleanedCount} пустых комнат`,
      cleaned: cleanedCount
    });
  } catch (error) {
    console.error('❌ Ошибка очистки комнат:', error);
    res.status(500).json({
      success: false,
      error: 'Ошибка сервера'
    });
  }
});

// API для получения статистики сервера
app.get('/api/stats', (req, res) => {
  try {
    const totalRooms = rooms.size;
    let totalUsers = 0;
    let activeRooms = 0;

    rooms.forEach(room => {
      totalUsers += room.participants.size;
      if (room.participants.size > 0) {
        activeRooms++;
      }
    });

    res.json({
      success: true,
      stats: {
        totalRooms: totalRooms,
        activeRooms: activeRooms,
        totalUsers: totalUsers,
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        nodeVersion: process.version
      }
    });
  } catch (error) {
    console.error('❌ Ошибка получения статистики:', error);
    res.status(500).json({
      success: false,
      error: 'Ошибка сервера'
    });
  }
});

// Fallback для WebSocket сообщений через HTTP (для Long Polling)
app.post('/api/ws', (req, res) => {
  try {
    const { type, roomId, userName, message, targetUserId, offer, answer, candidate } = req.body;

    // Эмуляция обработки WebSocket сообщений через HTTP
    // В реальном приложении здесь нужно интегрировать с основной логикой

    switch (type) {
      case 'create-room':
        const newRoomId = generateRoomId();
        const roomName = req.body.roomName || `Комната ${newRoomId}`;

        rooms.set(newRoomId, {
          id: newRoomId,
          name: roomName,
          creator: userName,
          participants: new Map(),
          createdAt: new Date()
        });

        res.json({
          type: 'room-created',
          roomId: newRoomId,
          roomName: roomName
        });
        break;

      case 'join-room':
        if (!rooms.has(roomId)) {
          return res.status(404).json({
            type: 'error',
            message: 'Комната не найдена'
          });
        }

        // Здесь должна быть полная логика присоединения
        res.json({
          type: 'room-joined',
          roomId: roomId,
          roomName: rooms.get(roomId).name,
          yourId: generateUserId()
        });
        break;

      case 'chat-message':
        if (rooms.has(roomId)) {
          broadcastToRoom(roomId, {
            type: 'chat-message',
            message: message,
            user: { name: userName },
            timestamp: new Date().toISOString()
          });
        }
        res.json({ success: true });
        break;

      default:
        res.status(400).json({
          type: 'error',
          message: 'Неподдерживаемый тип сообщения'
        });
    }
  } catch (error) {
    console.error('❌ Ошибка обработки HTTP WebSocket:', error);
    res.status(500).json({
      type: 'error',
      message: 'Ошибка сервера'
    });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  const totalRooms = rooms.size;
  let totalUsers = 0;

  rooms.forEach(room => {
    totalUsers += room.participants.size;
  });

  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    rooms: totalRooms,
    totalUsers: totalUsers,
    uptime: process.uptime()
  });
});

// Статус сервера
app.get('/status', (req, res) => {
  const totalRooms = rooms.size;
  let totalUsers = 0;
  let activeRooms = 0;

  rooms.forEach(room => {
    totalUsers += room.participants.size;
    if (room.participants.size > 0) {
      activeRooms++;
    }
  });

  res.json({
    status: 'running',
    server: 'TrinityBridge Video Conference',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    statistics: {
      totalRooms: totalRooms,
      activeRooms: activeRooms,
      totalUsers: totalUsers,
      emptyRooms: totalRooms - activeRooms
    },
    system: {
      uptime: process.uptime(),
      nodeVersion: process.version,
      platform: process.platform,
      memory: process.memoryUsage()
    }
  });
});

// Graceful shutdown
function gracefulShutdown() {
  console.log('🔄 Получен сигнал завершения, закрываю сервер...');

  // Уведомляем всех клиентов о закрытии
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({
        type: 'server-shutdown',
        message: 'Сервер перезапускается, попробуйте подключиться через несколько секунд'
      }));
    }
  });

  // Закрываем WebSocket сервер
  wss.close(() => {
    console.log('✅ WebSocket сервер закрыт');
  });

  // Закрываем HTTP сервер
  server.close(() => {
    console.log('✅ HTTP сервер закрыт');
    process.exit(0);
  });

  // Принудительное завершение через 10 секунд
  setTimeout(() => {
    console.log('❌ Принудительное завершение');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Обработка необработанных исключений
process.on('uncaughtException', (error) => {
  console.error('❌ Необработанное исключение:', error);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Необработанный промис:', reason);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('🚀 Сервер запущен!');
  console.log(`📍 Порт: ${PORT}`);
  console.log(`🌐 WebSocket: ws://localhost:${PORT}/ws`);
  console.log(`📊 Статус: http://localhost:${PORT}/status`);
  console.log(`❤️  Health: http://localhost:${PORT}/health`);
  console.log('✅ Система комнат готова к работе');
});

module.exports = { app, server, rooms };