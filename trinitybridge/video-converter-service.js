const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs').promises;

class VideoConverter {
  constructor() {
    this.activeProcesses = new Map();
  }

  async convertVideo(inputPath, outputPath, options = {}) {
    return new Promise(async (resolve, reject) => {
      // Валидация входных параметров
      if (!inputPath || !outputPath) {
        return reject(new Error('Не указаны входной или выходной путь'));
      }

      try {
        await fs.access(inputPath);
      } catch (error) {
        return reject(new Error(`Входной файл не существует: ${inputPath}`));
      }

      const defaultOptions = {
        format: 'mp4',
        crf: '23',
        preset: 'medium',
        audioCodec: 'aac',
        videoCodec: 'libx264',
        ...options
      };

      const args = [
        '-i', inputPath,
        '-c:v', defaultOptions.videoCodec,
        '-preset', defaultOptions.preset,
        '-crf', defaultOptions.crf,
        '-c:a', defaultOptions.audioCodec,
        '-movflags', '+faststart',
        '-y', // Перезаписывать выходной файл
        outputPath
      ];

      console.log(`Запуск конвертации: ffmpeg ${args.join(' ')}`);

      const ffmpegProcess = spawn('ffmpeg', args);
      const processId = Date.now().toString();

      this.activeProcesses.set(processId, ffmpegProcess);

      let stderrData = '';

      ffmpegProcess.stderr.on('data', (data) => {
        stderrData += data.toString();
      });

      ffmpegProcess.on('close', (code) => {
        this.activeProcesses.delete(processId);

        if (code === 0) {
          console.log(`Конвертация завершена: ${outputPath}`);
          resolve({ success: true, outputPath });
        } else {
          console.error(`Ошибка конвертации (код ${code}):`, stderrData);
          reject(new Error(`FFmpeg ошибка: ${stderrData.slice(-200)}`));
        }
      });

      ffmpegProcess.on('error', (error) => {
        this.activeProcesses.delete(processId);
        console.error('Ошибка запуска FFmpeg:', error);
        reject(new Error(`Не удалось запустить FFmpeg: ${error.message}`));
      });

      // Таймаут для процесса
      setTimeout(() => {
        if (this.activeProcesses.has(processId)) {
          ffmpegProcess.kill('SIGTERM');
          reject(new Error('Таймаут конвертации'));
        }
      }, 300000); // 5 минут таймаут
    });
  }

  // Остановка всех процессов
  stopAllProcesses() {
    this.activeProcesses.forEach((process, id) => {
      process.kill('SIGTERM');
      console.log(`Остановлен процесс конвертации: ${id}`);
    });
    this.activeProcesses.clear();
  }

  // Получение статуса
  getStatus() {
    return {
      activeProcesses: this.activeProcesses.size,
      memoryUsage: process.memoryUsage()
    };
  }
}

module.exports = VideoConverter;