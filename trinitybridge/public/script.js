class VideoConference {
    constructor() {
        this.localStream = null;
        this.remoteStreams = new Map();
        this.peerConnections = new Map();
        this.screenStream = null;
        this.mediaRecorder = null;
        this.recordedChunks = [];
        this.isRecording = false;
        this.ws = null;
        this.userId = null;
        this.userName = 'Участник';
        this.currentRoom = null;
        this.roomName = '';
        this.participants = new Map();
        this.availableRooms = [];

        // Новые переменные для управления медиа
        this.isVideoEnabled = true;
        this.isAudioEnabled = true;
        this.localVideoTrack = null;
        this.localAudioTrack = null;

        this.initializeApp();
    }

    initializeApp() {
        this.setupEventListeners();
        this.connectWebSocket();
        this.showLobby();
    }

    connectWebSocket() {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/ws`;

        console.log('🔌 Подключение к WebSocket:', wsUrl);

        try {
            this.ws = new WebSocket(wsUrl);

            this.ws.onopen = () => {
                console.log('✅ WebSocket соединение установлено');
                this.updateConnectionStatus(true);
                this.loadRoomsList();
                this.showNotification('Соединение установлено', 'success');
            };

            this.ws.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    console.log('📨 Получено сообщение:', data.type);
                    this.handleWebSocketMessage(data);
                } catch (error) {
                    console.error('❌ Ошибка обработки сообщения:', error);
                }
            };

            this.ws.onclose = (event) => {
                console.log('🔌 WebSocket соединение закрыто:', event.code, event.reason);
                this.updateConnectionStatus(false);

                if (event.code !== 1000) {
                    this.showNotification('Переподключение через 5 сек...', 'info');
                    setTimeout(() => this.connectWebSocket(), 5000);
                }
            };

            this.ws.onerror = (error) => {
                console.error('❌ WebSocket ошибка:', error);
                this.updateConnectionStatus(false);
            };

        } catch (error) {
            console.error('❌ Ошибка создания WebSocket:', error);
            this.showNotification('Ошибка подключения к серверу', 'error');
        }
    }

    updateConnectionStatus(connected) {
        const statusElement = document.getElementById('connectionStatus');
        if (statusElement) {
            statusElement.textContent = connected ? '✅ Соединение установлено' : '❌ Соединение отключено';
            statusElement.style.color = connected ? 'green' : 'red';
            statusElement.style.fontWeight = 'bold';
        }
    }

    handleWebSocketMessage(data) {
        switch (data.type) {
            case 'room-created':
                this.showNotification(`Комната "${data.roomName}" создана! ID: ${data.roomId}`, 'success');
                document.getElementById('roomIdInput').value = data.roomId;
                break;

            case 'room-joined':
                this.currentRoom = data.roomId;
                this.roomName = data.roomName;
                this.userId = data.yourId;
                data.participants.forEach(participant => {
                    this.participants.set(participant.id, participant);
                });
                this.showConference();
                this.updateRoomInfo();
                this.updateParticipantsList();
                this.addChatMessage('system', `Вы присоединились к комнате "${this.roomName}"`);
                break;

            case 'rooms-list':
                this.availableRooms = data.rooms;
                this.updateRoomsList();
                break;

            case 'user-joined':
                this.participants.set(data.user.id, data.user);
                this.updateParticipantsList();
                this.addChatMessage('system', `Пользователь ${data.user.name} присоединился`);
                if (this.localStream) {
                    this.createPeerConnection(data.user.id);
                }
                break;

            case 'user-left':
                this.participants.delete(data.userId);
                this.updateParticipantsList();
                this.removeRemoteVideo(data.userId);
                this.addChatMessage('system', `Пользователь покинул комнату`);
                break;

            case 'webrtc-offer':
                this.handleOffer(data.senderId, data.offer);
                break;

            case 'webrtc-answer':
                this.handleAnswer(data.senderId, data.answer);
                break;

            case 'ice-candidate':
                this.handleIceCandidate(data.senderId, data.candidate);
                break;

            case 'chat-message':
                this.addChatMessage(data.user.name, data.message);
                break;

            case 'media-state':
                this.updateRemoteMediaState(data.userId, data.videoEnabled, data.audioEnabled);
                break;

            case 'error':
                this.showNotification(data.message, 'error');
                break;
        }
    }

    setupEventListeners() {
        // Кнопки лобби
        document.getElementById('createRoomBtn').addEventListener('click', () => {
            this.createRoom();
        });

        document.getElementById('joinRoomBtn').addEventListener('click', () => {
            this.joinRoom();
        });

        document.getElementById('refreshRoomsBtn').addEventListener('click', () => {
            this.loadRoomsList();
        });

        // Кнопки конференции
        document.getElementById('startCall').addEventListener('click', () => {
            this.startCall();
        });

        document.getElementById('toggleVideo').addEventListener('click', () => {
            this.toggleVideo();
        });

        document.getElementById('toggleAudio').addEventListener('click', () => {
            this.toggleAudio();
        });

        document.getElementById('shareScreen').addEventListener('click', () => {
            this.shareScreen();
        });

        document.getElementById('stopScreen').addEventListener('click', () => {
            this.stopScreenShare();
        });

        document.getElementById('startRecord').addEventListener('click', () => {
            this.startRecording();
        });

        document.getElementById('stopRecord').addEventListener('click', () => {
            this.stopRecording();
        });

        document.getElementById('downloadRecord').addEventListener('click', () => {
            this.downloadRecording();
        });

        document.getElementById('leaveRoomBtn').addEventListener('click', () => {
            this.leaveRoom();
        });

        document.getElementById('updateName').addEventListener('click', () => {
            this.updateUserName();
        });

        document.getElementById('sendChat').addEventListener('click', () => {
            this.sendChatMessage();
        });

        // Enter для чата
        document.getElementById('chatInput').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.sendChatMessage();
            }
        });

        // Enter для ID комнаты
        document.getElementById('roomIdInput').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.joinRoom();
            }
        });

        // Обработчик выхода из полноэкранного режима
        document.addEventListener('fullscreenchange', () => {
            this.updateFullscreenButtons();
        });
    }

    showLobby() {
        document.getElementById('lobbyView').style.display = 'block';
        document.getElementById('conferenceView').style.display = 'none';
        this.loadRoomsList();
    }

    showConference() {
        document.getElementById('lobbyView').style.display = 'none';
        document.getElementById('conferenceView').style.display = 'block';
    }

    createRoom() {
        const roomName = document.getElementById('roomNameInput').value || `Комната ${Date.now()}`;
        const userName = document.getElementById('userNameLobby').value || 'Участник';

        if (!userName.trim()) {
            this.showNotification('Введите ваше имя', 'error');
            return;
        }

        this.userName = userName;

        console.log('🎯 Создание комнаты:', { roomName, userName });

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({
                type: 'create-room',
                roomName: roomName,
                userName: this.userName
            }));
        } else {
            this.showNotification('Нет соединения с сервером', 'error');
        }
    }

    joinRoom() {
        const roomId = document.getElementById('roomIdInput').value.trim();
        const userName = document.getElementById('userNameLobby').value || 'Участник';

        if (!roomId) {
            this.showNotification('Введите ID комнаты', 'error');
            return;
        }

        if (!userName.trim()) {
            this.showNotification('Введите ваше имя', 'error');
            return;
        }

        this.userName = userName;

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({
                type: 'join-room',
                roomId: roomId,
                userName: this.userName
            }));
        } else {
            this.showNotification('Нет соединения с сервером', 'error');
        }
    }

    joinRoomById(roomId) {
        const userName = document.getElementById('userNameLobby').value || 'Участник';
        this.userName = userName;

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({
                type: 'join-room',
                roomId: roomId,
                userName: this.userName
            }));
        }
    }

    leaveRoom() {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({
                type: 'leave-room'
            }));
        }

        // Очищаем состояние
        this.stopAllMedia();
        this.participants.clear();
        this.remoteStreams.clear();
        this.peerConnections.clear();
        this.currentRoom = null;

        this.showLobby();
        this.addChatMessage('system', 'Вы вышли из комнаты');
    }

    loadRoomsList() {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({
                type: 'list-rooms'
            }));
        }
    }

    updateRoomsList() {
        const roomsList = document.getElementById('roomsList');
        roomsList.innerHTML = '';

        if (this.availableRooms.length === 0) {
            roomsList.innerHTML = '<div class="no-rooms">Нет активных комнат</div>';
            return;
        }

        this.availableRooms.forEach(room => {
            const roomElement = document.createElement('div');
            roomElement.className = 'room-item';
            roomElement.innerHTML = `
                <div class="room-info">
                    <strong>${room.name}</strong>
                    <span class="room-id">ID: ${room.id}</span>
                    <div class="room-meta">
                        <span>👥 ${room.participants} участников</span>
                        <span>👑 ${room.creator}</span>
                    </div>
                </div>
                <button class="btn btn-primary btn-sm" onclick="videoConference.joinRoomById('${room.id}')">
                    Присоединиться
                </button>
            `;
            roomsList.appendChild(roomElement);
        });
    }

    updateRoomInfo() {
        document.getElementById('currentRoomName').textContent = this.roomName;
        document.getElementById('currentRoomId').textContent = this.currentRoom;
        document.getElementById('userName').value = this.userName;
    }

    async startCall() {
        try {
            // Получаем доступ к камере и микрофону
            this.localStream = await navigator.mediaDevices.getUserMedia({
                video: {
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    frameRate: { ideal: 30 }
                },
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });

            // Сохраняем отдельные треки для управления
            this.localVideoTrack = this.localStream.getVideoTracks()[0];
            this.localAudioTrack = this.localStream.getAudioTracks()[0];

            // Показываем локальное видео
            this.displayLocalVideo();

            // Создаем PeerConnection для всех участников
            this.participants.forEach((participant, userId) => {
                if (userId !== this.userId) {
                    this.createPeerConnection(userId);
                }
            });

            // Обновляем UI кнопок
            this.updateMediaControls();

            this.addChatMessage('system', 'Видеозвонок начат');

        } catch (error) {
            console.error('Ошибка доступа к медиаустройствам:', error);
            this.showNotification('Не удалось получить доступ к камере и микрофону', 'error');
        }
    }

    displayLocalVideo() {
        const localVideo = document.getElementById('localVideo');
        localVideo.srcObject = this.localStream;

        // Добавляем индикаторы состояния
        this.updateVideoIndicator();
        this.updateAudioIndicator();
    }

    // Управление видео
    toggleVideo() {
        if (!this.localVideoTrack) {
            this.showNotification('Сначала начните видеозвонок', 'error');
            return;
        }

        this.isVideoEnabled = !this.isVideoEnabled;
        this.localVideoTrack.enabled = this.isVideoEnabled;

        // Обновляем UI
        this.updateVideoIndicator();
        this.updateMediaControls();

        // Уведомляем других участников
        this.broadcastMediaState();

        this.showNotification(
            this.isVideoEnabled ? 'Камера включена' : 'Камера выключена',
            'info'
        );
    }

    // Управление аудио
    toggleAudio() {
        if (!this.localAudioTrack) {
            this.showNotification('Сначала начните видеозвонок', 'error');
            return;
        }

        this.isAudioEnabled = !this.isAudioEnabled;
        this.localAudioTrack.enabled = this.isAudioEnabled;

        // Обновляем UI
        this.updateAudioIndicator();
        this.updateMediaControls();

        // Уведомляем других участников
        this.broadcastMediaState();

        this.showNotification(
            this.isAudioEnabled ? 'Микрофон включен' : 'Микрофон выключен',
            'info'
        );
    }

    // Обновление индикаторов на видео
    updateVideoIndicator() {
        const videoIndicator = document.getElementById('videoIndicator') || this.createVideoIndicator();

        if (this.isVideoEnabled) {
            videoIndicator.style.display = 'none';
        } else {
            videoIndicator.style.display = 'flex';
            videoIndicator.innerHTML = '📷 Выкл';
        }
    }

    updateAudioIndicator() {
        const audioIndicator = document.getElementById('audioIndicator') || this.createAudioIndicator();

        if (this.isAudioEnabled) {
            audioIndicator.style.display = 'none';
        } else {
            audioIndicator.style.display = 'flex';
            audioIndicator.innerHTML = '🎤 Выкл';
        }
    }

    createVideoIndicator() {
        const localVideoContainer = document.querySelector('.video-wrapper');
        const indicator = document.createElement('div');
        indicator.id = 'videoIndicator';
        indicator.className = 'media-indicator video-indicator';
        localVideoContainer.appendChild(indicator);
        return indicator;
    }

    createAudioIndicator() {
        const localVideoContainer = document.querySelector('.video-wrapper');
        const indicator = document.createElement('div');
        indicator.id = 'audioIndicator';
        indicator.className = 'media-indicator audio-indicator';
        localVideoContainer.appendChild(indicator);
        return indicator;
    }

    // Обновление кнопок управления
    updateMediaControls() {
        const videoBtn = document.getElementById('toggleVideo');
        const audioBtn = document.getElementById('toggleAudio');

        if (videoBtn) {
            videoBtn.innerHTML = this.isVideoEnabled ? '📷 Выкл' : '📷 Вкл';
            videoBtn.className = this.isVideoEnabled ? 'btn btn-warning' : 'btn btn-success';
        }

        if (audioBtn) {
            audioBtn.innerHTML = this.isAudioEnabled ? '🎤 Выкл' : '🎤 Вкл';
            audioBtn.className = this.isAudioEnabled ? 'btn btn-warning' : 'btn btn-success';
        }
    }

    // Рассылка состояния медиа другим участникам
    broadcastMediaState() {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({
                type: 'media-state',
                videoEnabled: this.isVideoEnabled,
                audioEnabled: this.isAudioEnabled,
                userId: this.userId
            }));
        }
    }

    // Полноэкранный режим
    toggleFullscreen(videoElement) {
        if (!document.fullscreenElement) {
            if (videoElement.requestFullscreen) {
                videoElement.requestFullscreen();
            } else if (videoElement.webkitRequestFullscreen) {
                videoElement.webkitRequestFullscreen();
            } else if (videoElement.msRequestFullscreen) {
                videoElement.msRequestFullscreen();
            }
        } else {
            if (document.exitFullscreen) {
                document.exitFullscreen();
            } else if (document.webkitExitFullscreen) {
                document.webkitExitFullscreen();
            } else if (document.msExitFullscreen) {
                document.msExitFullscreen();
            }
        }
    }

    updateFullscreenButtons() {
        const fullscreenBtns = document.querySelectorAll('.fullscreen-btn');
        fullscreenBtns.forEach(btn => {
            btn.innerHTML = document.fullscreenElement ? '⛷' : '⛶';
        });
    }

    // Отображение удаленного видео с кнопками управления
    displayRemoteVideo(userId, stream) {
        let remoteVideoContainer = document.getElementById(`remoteVideo-${userId}`);

        if (!remoteVideoContainer) {
            remoteVideoContainer = document.createElement('div');
            remoteVideoContainer.id = `remoteVideo-${userId}`;
            remoteVideoContainer.className = 'video-wrapper remote-video-wrapper';

            const remoteVideo = document.createElement('video');
            remoteVideo.className = 'remote-video';
            remoteVideo.autoplay = true;
            remoteVideo.playsInline = true;

            // Добавляем кнопку полноэкранного режима
            const fullscreenBtn = document.createElement('button');
            fullscreenBtn.className = 'fullscreen-btn';
            fullscreenBtn.innerHTML = '⛶';
            fullscreenBtn.title = 'Полноэкранный режим';
            fullscreenBtn.onclick = () => this.toggleFullscreen(remoteVideo);

            // Добавляем имя пользователя
            const userName = document.createElement('div');
            userName.className = 'remote-user-name';
            const participant = this.participants.get(userId);
            userName.textContent = participant ? participant.name : 'Участник';

            // Индикаторы состояния медиа
            const remoteVideoIndicator = document.createElement('div');
            remoteVideoIndicator.className = 'media-indicator remote-video-indicator';
            remoteVideoIndicator.innerHTML = '📷 Выкл';
            remoteVideoIndicator.style.display = 'none';

            const remoteAudioIndicator = document.createElement('div');
            remoteAudioIndicator.className = 'media-indicator remote-audio-indicator';
            remoteAudioIndicator.innerHTML = '🎤 Выкл';
            remoteAudioIndicator.style.display = 'none';

            remoteVideoContainer.appendChild(remoteVideo);
            remoteVideoContainer.appendChild(userName);
            remoteVideoContainer.appendChild(fullscreenBtn);
            remoteVideoContainer.appendChild(remoteVideoIndicator);
            remoteVideoContainer.appendChild(remoteAudioIndicator);

            const remoteVideosContainer = document.getElementById('remoteVideos');
            remoteVideosContainer.appendChild(remoteVideoContainer);
        }

        const remoteVideo = remoteVideoContainer.querySelector('video');
        remoteVideo.srcObject = stream;

        // Обновляем имя пользователя
        const participant = this.participants.get(userId);
        const userName = remoteVideoContainer.querySelector('.remote-user-name');
        if (participant && userName) {
            userName.textContent = participant.name;
        }
    }

    // Обновление состояния медиа удаленного пользователя
    updateRemoteMediaState(userId, videoEnabled, audioEnabled) {
        const remoteVideoContainer = document.getElementById(`remoteVideo-${userId}`);
        if (!remoteVideoContainer) return;

        const videoIndicator = remoteVideoContainer.querySelector('.remote-video-indicator');
        const audioIndicator = remoteVideoContainer.querySelector('.remote-audio-indicator');

        if (videoIndicator) {
            videoIndicator.style.display = videoEnabled ? 'none' : 'flex';
        }

        if (audioIndicator) {
            audioIndicator.style.display = audioEnabled ? 'none' : 'flex';
        }
    }

    createPeerConnection(targetUserId) {
        if (this.peerConnections.has(targetUserId)) return;

        const peerConnection = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        });

        // Добавляем локальные треки
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => {
                peerConnection.addTrack(track, this.localStream);
            });
        }

        // Обработка удаленных потоков
        peerConnection.ontrack = (event) => {
            const remoteStream = event.streams[0];
            this.remoteStreams.set(targetUserId, remoteStream);
            this.displayRemoteVideo(targetUserId, remoteStream);
        };

        // Генерация ICE кандидатов
        peerConnection.onicecandidate = (event) => {
            if (event.candidate && this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({
                    type: 'ice-candidate',
                    targetUserId: targetUserId,
                    candidate: event.candidate
                }));
            }
        };

        this.peerConnections.set(targetUserId, peerConnection);

        // Если у нас есть локальный стрим, создаем offer
        if (this.localStream) {
            this.createOffer(targetUserId);
        }
    }

    async createOffer(targetUserId) {
        try {
            const peerConnection = this.peerConnections.get(targetUserId);
            const offer = await peerConnection.createOffer();
            await peerConnection.setLocalDescription(offer);

            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({
                    type: 'webrtc-offer',
                    targetUserId: targetUserId,
                    offer: offer
                }));
            }
        } catch (error) {
            console.error('Ошибка создания offer:', error);
        }
    }

    async handleOffer(senderId, offer) {
        this.createPeerConnection(senderId);
        const peerConnection = this.peerConnections.get(senderId);

        try {
            await peerConnection.setRemoteDescription(offer);
            const answer = await peerConnection.createAnswer();
            await peerConnection.setLocalDescription(answer);

            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({
                    type: 'webrtc-answer',
                    targetUserId: senderId,
                    answer: answer
                }));
            }
        } catch (error) {
            console.error('Ошибка обработки offer:', error);
        }
    }

    async handleAnswer(senderId, answer) {
        const peerConnection = this.peerConnections.get(senderId);
        if (peerConnection) {
            await peerConnection.setRemoteDescription(answer);
        }
    }

    async handleIceCandidate(senderId, candidate) {
        const peerConnection = this.peerConnections.get(senderId);
        if (peerConnection) {
            await peerConnection.addIceCandidate(candidate);
        }
    }

    removeRemoteVideo(userId) {
        const remoteVideo = document.getElementById(`remoteVideo-${userId}`);
        if (remoteVideo) {
            remoteVideo.remove();
        }
        this.remoteStreams.delete(userId);

        const peerConnection = this.peerConnections.get(userId);
        if (peerConnection) {
            peerConnection.close();
        }
        this.peerConnections.delete(userId);
    }

    async shareScreen() {
        try {
            this.screenStream = await navigator.mediaDevices.getDisplayMedia({
                video: true,
                audio: true
            });

            // Заменяем видео трек на всех PeerConnection
            const videoTrack = this.screenStream.getVideoTracks()[0];
            this.peerConnections.forEach((pc, userId) => {
                const sender = pc.getSenders().find(s =>
                    s.track && s.track.kind === 'video'
                );
                if (sender) {
                    sender.replaceTrack(videoTrack);
                }
            });

            // Обновляем локальное видео
            const localVideo = document.getElementById('localVideo');
            const currentStream = new MediaStream([
                videoTrack,
                ...this.localStream.getAudioTracks()
            ]);
            localVideo.srcObject = currentStream;

            this.addChatMessage('system', 'Демонстрация экрана начата');

        } catch (error) {
            console.error('Ошибка демонстрации экрана:', error);
        }
    }

    async stopScreenShare() {
        if (this.screenStream) {
            this.screenStream.getTracks().forEach(track => track.stop());
            this.screenStream = null;

            // Возвращаем камеру
            const videoTrack = this.localStream.getVideoTracks()[0];
            this.peerConnections.forEach((pc, userId) => {
                const sender = pc.getSenders().find(s =>
                    s.track && s.track.kind === 'video'
                );
                if (sender) {
                    sender.replaceTrack(videoTrack);
                }
            });

            const localVideo = document.getElementById('localVideo');
            localVideo.srcObject = this.localStream;

            this.addChatMessage('system', 'Демонстрация экрана остановлена');
        }
    }

    startRecording() {
        if (this.localStream && !this.isRecording) {
            this.recordedChunks = [];
            this.mediaRecorder = new MediaRecorder(this.localStream);

            this.mediaRecorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    this.recordedChunks.push(event.data);
                }
            };

            this.mediaRecorder.start();
            this.isRecording = true;
            this.addChatMessage('system', 'Запись начата');
        }
    }

    stopRecording() {
        if (this.mediaRecorder && this.isRecording) {
            this.mediaRecorder.stop();
            this.isRecording = false;
            this.addChatMessage('system', 'Запись остановлена');
        }
    }

    downloadRecording() {
        if (this.recordedChunks.length > 0) {
            const blob = new Blob(this.recordedChunks, { type: 'video/webm' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `record-${new Date().toISOString()}.webm`;
            a.click();
            URL.revokeObjectURL(url);
        }
    }

    updateVideoQuality(hd) {
        console.log('HD качество:', hd);
    }

    updateUserName() {
        const newName = document.getElementById('userName').value || 'Участник';
        if (newName !== this.userName) {
            this.userName = newName;
            this.addChatMessage('system', `Имя изменено на: ${this.userName}`);
        }
    }

    sendChatMessage() {
        const chatInput = document.getElementById('chatInput');
        const message = chatInput.value.trim();

        if (message && this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({
                type: 'chat-message',
                message: message
            }));

            chatInput.value = '';
        }
    }

    addChatMessage(sender, message) {
        const chatMessages = document.getElementById('chatMessages');
        const messageElement = document.createElement('div');
        messageElement.className = 'chat-message';

        const timestamp = new Date().toLocaleTimeString();
        messageElement.innerHTML = `
            <strong>${sender}:</strong> ${message}
            <span class="timestamp">${timestamp}</span>
        `;

        chatMessages.appendChild(messageElement);
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    updateParticipantsList() {
        const participantsList = document.getElementById('participantsList');
        participantsList.innerHTML = '';

        this.participants.forEach(participant => {
            const participantElement = document.createElement('div');
            participantElement.className = 'participant';
            participantElement.textContent = participant.name;
            participantsList.appendChild(participantElement);
        });

        // Обновляем счетчик участников
        const participantsCount = document.querySelector('.participants-count');
        if (participantsCount) {
            participantsCount.textContent = this.participants.size;
        }
    }

    stopAllMedia() {
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => track.stop());
            this.localStream = null;
        }
        if (this.screenStream) {
            this.screenStream.getTracks().forEach(track => track.stop());
            this.screenStream = null;
        }
        this.peerConnections.forEach(pc => pc.close());
        this.peerConnections.clear();
        this.remoteStreams.clear();

        this.localVideoTrack = null;
        this.localAudioTrack = null;
        this.isVideoEnabled = true;
        this.isAudioEnabled = true;

        // Очищаем видео элементы
        document.getElementById('localVideo').srcObject = null;
        document.getElementById('remoteVideos').innerHTML = '';

        // Сбрасываем кнопки
        this.updateMediaControls();
    }

    showNotification(message, type = 'info') {
        const notification = document.createElement('div');
        notification.className = `notification ${type}`;
        notification.innerHTML = `
            <div class="notification-content">
                <span class="notification-icon">${this.getNotificationIcon(type)}</span>
                <span class="notification-text">${message}</span>
            </div>
        `;

        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 15px 20px;
            background: ${this.getNotificationColor(type)};
            color: white;
            border-radius: 10px;
            z-index: 10000;
            box-shadow: 0 5px 15px rgba(0,0,0,0.2);
            animation: slideInRight 0.3s ease;
            max-width: 400px;
            font-weight: 500;
        `;

        document.body.appendChild(notification);

        setTimeout(() => {
            notification.style.animation = 'slideOutRight 0.3s ease';
            setTimeout(() => {
                if (notification.parentNode) {
                    notification.parentNode.removeChild(notification);
                }
            }, 300);
        }, 4000);
    }

    getNotificationIcon(type) {
        switch (type) {
            case 'success': return '✅';
            case 'error': return '❌';
            case 'info': return 'ℹ️';
            default: return '💡';
        }
    }

    getNotificationColor(type) {
        switch (type) {
            case 'success': return '#27ae60';
            case 'error': return '#e74c3c';
            case 'info': return '#3498db';
            default: return '#95a5a6';
        }
    }
}

// Добавляем CSS анимации для уведомлений
const style = document.createElement('style');
style.textContent = `
    @keyframes slideInRight {
        from {
            transform: translateX(100%);
            opacity: 0;
        }
        to {
            transform: translateX(0);
            opacity: 1;
        }
    }

    @keyframes slideOutRight {
        from {
            transform: translateX(0);
            opacity: 1;
        }
        to {
            transform: translateX(100%);
            opacity: 0;
        }
    }

    .notification-content {
        display: flex;
        align-items: center;
        gap: 10px;
    }

    /* Индикаторы состояния медиа */
    .media-indicator {
        position: absolute;
        background: rgba(0, 0, 0, 0.7);
        color: white;
        padding: 5px 10px;
        border-radius: 15px;
        font-size: 12px;
        font-weight: bold;
        z-index: 10;
        display: flex;
        align-items: center;
        gap: 5px;
    }

    .video-indicator {
        top: 10px;
        left: 10px;
    }

    .audio-indicator {
        top: 10px;
        right: 10px;
    }

    .remote-video-indicator {
        top: 40px;
        left: 10px;
    }

    .remote-audio-indicator {
        top: 40px;
        right: 10px;
    }

    /* Кнопка полноэкранного режима */
    .fullscreen-btn {
        position: absolute;
        bottom: 10px;
        right: 10px;
        background: rgba(0, 0, 0, 0.7);
        color: white;
        border: none;
        border-radius: 5px;
        padding: 8px 12px;
        cursor: pointer;
        z-index: 10;
        font-size: 16px;
        transition: all 0.3s ease;
    }

    .fullscreen-btn:hover {
        background: rgba(0, 0, 0, 0.9);
        transform: scale(1.1);
    }

    /* Имя пользователя на видео */
    .remote-user-name {
        position: absolute;
        bottom: 10px;
        left: 10px;
        background: rgba(0, 0, 0, 0.7);
        color: white;
        padding: 5px 10px;
        border-radius: 15px;
        font-size: 12px;
        font-weight: bold;
        z-index: 10;
    }

    /* Стили для полноэкранного режима */
    video:fullscreen {
        width: 100vw;
        height: 100vh;
        object-fit: contain;
    }

    .video-wrapper:fullscreen {
        background: black;
        display: flex;
        align-items: center;
        justify-content: center;
    }

    .video-wrapper:fullscreen video {
        max-width: 100%;
        max-height: 100%;
    }
`;
document.head.appendChild(style);

// Инициализация приложения когда DOM загружен
document.addEventListener('DOMContentLoaded', () => {
    window.videoConference = new VideoConference();
});