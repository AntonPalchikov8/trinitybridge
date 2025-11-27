class VideoConference {
    constructor() {
        this.initializeRTCPeerConnection();
        this.localStream = null;
        this.screenStream = null;
        this.remoteStreams = new Map();
        this.recordedChunks = [];
        this.mediaRecorder = null;
        this.isRecording = false;
        this.socket = null;
        this.peers = new Map();
        this.roomId = null;
        this.userName = '';
        this.videoQuality = 'hd'; // hd, sd, low
        this.bitrate = 2500000; // 2.5 Mbps

        this.initializeSocket();
        this.setupEventListeners();
        this.initializeUser();
    }

    initializeRTCPeerConnection() {
        // Патчим RTCPeerConnection для работы с IP
        const originalCreateOffer = RTCPeerConnection.prototype.createOffer;
        RTCPeerConnection.prototype.createOffer = async function(options) {
            const offer = await originalCreateOffer.call(this, options);

            // Убираем ограничения для IP-адресов
            offer.sdp = offer.sdp.replace(/a=ice-options:trickle\r\n/g, '');
            offer.sdp = offer.sdp.replace(/a=extmap-allow-mixed\r\n/g, '');

            return offer;
        };
    }

    initializeSocket() {
        // Подключаемся к серверу по IP
        const serverUrl = window.location.origin.replace('https', 'wss').replace('http', 'ws');
        this.socket = io(serverUrl, {
            transports: ['websocket', 'polling'],
            upgrade: true,
            secure: window.location.protocol === 'https:',
            // Разрешаем самоподписанные сертификаты
            rejectUnauthorized: false
        });

    initializeUser() {
        // Генерируем имя пользователя
        this.userName = `User${Math.random().toString(36).substr(2, 6)}`;

        // Запрашиваем комнату у сервера
        this.createOrJoinRoom();
    }

    async createOrJoinRoom() {
        const urlParams = new URLSearchParams(window.location.search);
        this.roomId = urlParams.get('room') || 'default-room';

        try {
            // Создаем или присоединяемся к комнате
            const response = await fetch('/api/rooms', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    maxParticipants: 50
                })
            });

            const data = await response.json();
            this.roomId = data.roomId;

            // Обновляем URL
            window.history.replaceState({}, '', `?room=${this.roomId}`);

            this.socket.emit('join-room', {
                roomId: this.roomId,
                userName: this.userName
            });

        } catch (error) {
            console.error('Error creating room:', error);
            // Используем roomId из URL
            this.socket.emit('join-room', {
                roomId: this.roomId,
                userName: this.userName
            });
        }
    }

    initializeSocket() {
        this.socket = io({
            transports: ['websocket', 'polling'],
            upgrade: true
        });

        this.socket.on('connect', () => {
            console.log('Connected to server');
            this.updateUI();
        });

        this.socket.on('disconnect', () => {
            console.log('Disconnected from server');
            this.showReconnectMessage();
        });

        this.socket.on('ice-servers', (data) => {
            this.iceServers = data.iceServers;
        });

        this.socket.on('room-participants', (data) => {
            data.participants.forEach(participant => {
                this.handleUserJoined(participant);
            });
        });

        this.socket.on('user-joined', (data) => {
            this.handleUserJoined(data);
        });

        this.socket.on('user-left', (data) => {
            this.handleUserLeft(data.userId);
        });

        this.socket.on('new-message', (data) => {
            this.displayMessage(data);
        });

        this.socket.on('user-screen-share-changed', (data) => {
            this.updateUserScreenShareStatus(data);
        });

        this.socket.on('user-quality-changed', (data) => {
            this.updateVideoQuality(data.userId, data.quality);
        });

        // WebRTC events
        this.socket.on('offer', this.handleOffer.bind(this));
        this.socket.on('answer', this.handleAnswer.bind(this));
        this.socket.on('ice-candidate', this.handleIceCandidate.bind(this));
    }

    async initializeMedia(constraints = null) {
        try {
            const defaultConstraints = {
                video: {
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    frameRate: { ideal: 30 },
                    bitrate: this.bitrate
                },
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            };

            this.localStream = await navigator.mediaDevices.getUserMedia(
                constraints || defaultConstraints
            );

            document.getElementById('localVideo').srcObject = this.localStream;
            this.updateUI();

        } catch (error) {
            console.error('Error accessing media devices:', error);
            this.showError('Не удалось получить доступ к камере и микрофону');
        }
    }

    async changeVideoQuality(quality) {
        this.videoQuality = quality;

        const constraints = {
            low: {
                video: { width: 320, height: 240, frameRate: 15, bitrate: 500000 },
                audio: true
            },
            sd: {
                video: { width: 640, height: 480, frameRate: 24, bitrate: 1000000 },
                audio: true
            },
            hd: {
                video: { width: 1280, height: 720, frameRate: 30, bitrate: 2500000 },
                audio: true
            }
        };

        if (this.localStream) {
            this.localStream.getTracks().forEach(track => track.stop());
        }

        await this.initializeMedia(constraints[quality]);

        // Обновляем качество для всех пиров
        for (const [peerId, peer] of this.peers) {
            const videoSender = peer.getSenders().find(s =>
                s.track && s.track.kind === 'video'
            );
            if (videoSender && this.localStream) {
                const videoTrack = this.localStream.getVideoTracks()[0];
                await videoSender.replaceTrack(videoTrack);

                // Обновляем параметры битрейта
                const parameters = videoSender.getParameters();
                if (!parameters.encodings) {
                    parameters.encodings = [{}];
                }
                parameters.encodings[0].maxBitrate = constraints[quality].video.bitrate;
                await videoSender.setParameters(parameters);
            }
        }

        this.socket.emit('change-video-quality', { quality });
    }

    async shareScreen() {
        try {
            const displayMediaOptions = {
                video: {
                    cursor: 'always',
                    displaySurface: 'window',
                    logicalSurface: true,
                    width: 1920,
                    height: 1080,
                    frameRate: 30,
                    bitrate: 4000000 // 4 Mbps для экрана
                },
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false,
                    sampleRate: 48000,
                    channelCount: 2
                }
            };

            this.screenStream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions);

            // Обработка остановки sharing через браузер
            this.screenStream.getVideoTracks()[0].onended = () => {
                this.stopScreenShare();
            };

            document.getElementById('localVideo').srcObject = this.screenStream;

            // Заменяем видеотрек у всех пиров
            for (const [peerId, peer] of this.peers) {
                const videoTrack = this.screenStream.getVideoTracks()[0];
                const sender = peer.getSenders().find(s =>
                    s.track && s.track.kind === 'video'
                );
                if (sender) {
                    await sender.replaceTrack(videoTrack);

                    // Увеличиваем битрейт для screen sharing
                    const parameters = sender.getParameters();
                    if (!parameters.encodings) {
                        parameters.encodings = [{}];
                    }
                    parameters.encodings[0].maxBitrate = 4000000;
                    await sender.setParameters(parameters);
                }
            }

            this.socket.emit('toggle-screen-share', { isSharing: true });
            this.updateUI();

        } catch (error) {
            console.error('Error sharing screen:', error);
            this.showError('Не удалось начать демонстрацию экрана');
        }
    }

    async createPeerConnection(userId) {
        const configuration = {
            iceServers: this.iceServers || [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ],
            sdpSemantics: 'unified-plan',
            bundlePolicy: 'max-bundle',
            rtcpMuxPolicy: 'require'
        };

        const peerConnection = new RTCPeerConnection(configuration);

        // Добавляем локальные треки
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => {
                const sender = peerConnection.addTrack(track, this.localStream);

                // Настраиваем битрейт для видео
                if (track.kind === 'video') {
                    const parameters = sender.getParameters();
                    if (!parameters.encodings) {
                        parameters.encodings = [{}];
                    }
                    parameters.encodings[0].maxBitrate = this.bitrate;
                    sender.setParameters(parameters);
                }
            });
        }

        // Обработка удаленных потоков
        peerConnection.ontrack = (event) => {
            const [remoteStream] = event.streams;
            this.addRemoteVideo(userId, remoteStream);
        };

        // ICE кандидаты
        peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                this.socket.emit('ice-candidate', {
                    target: userId,
                    candidate: event.candidate
                });
            }
        };

        peerConnection.onconnectionstatechange = () => {
            console.log(`Connection state with ${userId}: ${peerConnection.connectionState}`);

            if (peerConnection.connectionState === 'connected') {
                this.updateConnectionStatus(userId, 'connected');
            } else if (peerConnection.connectionState === 'disconnected') {
                this.updateConnectionStatus(userId, 'disconnected');
            }
        };

        this.peers.set(userId, peerConnection);
        return peerConnection;
    }

    // Добавляем методы для чата
    sendMessage(message) {
        if (message.trim()) {
            this.socket.emit('send-message', { message });
            this.displayMessage({
                userId: this.socket.id,
                userData: { name: this.userName },
                message: message,
                timestamp: new Date()
            });
        }
    }

    displayMessage(data) {
        const chatMessages = document.getElementById('chatMessages');
        const messageElement = document.createElement('div');
        messageElement.className = `message ${data.userId === this.socket.id ? 'own-message' : 'other-message'}`;

        const time = new Date(data.timestamp).toLocaleTimeString();
        messageElement.innerHTML = `
            <div class="message-sender">${data.userData.name}</div>
            <div class="message-text">${this.escapeHtml(data.message)}</div>
            <div class="message-time">${time}</div>
        `;

        chatMessages.appendChild(messageElement);
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // Обновленный метод записи с поддержкой MP4
    async startRecording() {
        try {
            const stream = this.screenStream || this.localStream;
            if (!stream) {
                this.showError('Сначала начните звонок или поделитесь экраном');
                return;
            }

            this.recordedChunks = [];

            // Пробуем разные MIME types для лучшей совместимости
            const mimeTypes = [
                'video/webm;codecs=vp9,opus',
                'video/webm;codecs=vp8,opus',
                'video/webm;codecs=h264,opus',
                'video/mp4;codecs=h264,aac'
            ];

            let supportedType = '';
            for (const mimeType of mimeTypes) {
                if (MediaRecorder.isTypeSupported(mimeType)) {
                    supportedType = mimeType;
                    break;
                }
            }

            if (!supportedType) {
                supportedType = 'video/webm';
            }

            this.mediaRecorder = new MediaRecorder(stream, {
                mimeType: supportedType,
                videoBitsPerSecond: 2500000
            });

            this.mediaRecorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    this.recordedChunks.push(event.data);
                }
            };

            this.mediaRecorder.onstop = () => {
                this.downloadRecording();
            };

            this.mediaRecorder.start(1000); // Собираем данные каждую секунду
            this.isRecording = true;
            this.updateUI();

        } catch (error) {
            console.error('Error starting recording:', error);
            this.showError('Не удалось начать запись');
        }
    }

    downloadRecording() {
        if (this.recordedChunks.length === 0) {
            this.showError('Нет записанного видео');
            return;
        }

        const blob = new Blob(this.recordedChunks, {
            type: this.mediaRecorder.mimeType
        });

        const url = URL.createObjectURL(blob);
        const extension = this.mediaRecorder.mimeType.includes('mp4') ? 'mp4' : 'webm';

        const a = document.createElement('a');
        a.href = url;
        a.download = `conference-${new Date().toISOString()}.${extension}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        this.isRecording = false;
        this.updateUI();
    }

    // Вспомогательные методы UI
    updateUI() {
        const isConnected = this.socket && this.socket.connected;
        const hasLocalStream = !!this.localStream;
        const isScreenSharing = !!this.screenStream;

        document.getElementById('connectionStatus').textContent =
            isConnected ? 'Подключено' : 'Отключено';
        document.getElementById('connectionStatus').className =
            `status ${isConnected ? 'connected' : 'disconnected'}`;

        document.getElementById('shareScreen').style.display =
            isScreenSharing ? 'none' : 'inline-block';
        document.getElementById('stopScreen').style.display =
            isScreenSharing ? 'inline-block' : 'none';

        document.getElementById('startRecording').style.display =
            this.isRecording ? 'none' : 'inline-block';
        document.getElementById('stopRecording').style.display =
            this.isRecording ? 'inline-block' : 'none';
        document.getElementById('downloadRecording').style.display =
            this.recordedChunks.length > 0 && !this.isRecording ? 'inline-block' : 'none';
    }

    showError(message) {
        // Реализация показа ошибок
        console.error(message);
        alert(message);
    }

    showReconnectMessage() {
        // Реализация показа сообщения о переподключении
        console.log('Attempting to reconnect...');
    }
}

// Инициализация при загрузке страницы
document.addEventListener('DOMContentLoaded', () => {
    window.videoConference = new VideoConference();
});