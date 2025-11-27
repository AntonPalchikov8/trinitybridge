const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs');
const path = require('path');

class VideoConverter {
    constructor() {
        this.setupFFmpegPath();
    }

    setupFFmpegPath() {
        if (process.env.FFMPEG_PATH) {
            ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
        }
    }

    async convertWebmToMp4(inputPath, outputPath) {
        return new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .output(outputPath)
                .videoCodec('libx264')
                .audioCodec('aac')
                .outputOptions([
                    '-preset fast',
                    '-crf 23',
                    '-movflags +faststart'
                ])
                .on('progress', (progress) => {
                    console.log(`Processing: ${Math.round(progress.percent)}% done`);
                })
                .on('end', () => {
                    console.log('Conversion finished');
                    resolve(outputPath);
                })
                .on('error', (err) => {
                    console.error('Conversion error:', err);
                    reject(err);
                })
                .run();
        });
    }

    async optimizeVideo(inputPath, outputPath, quality = 'medium') {
        const qualitySettings = {
            low: { videoBitrate: '500k', audioBitrate: '64k' },
            medium: { videoBitrate: '1500k', audioBitrate: '128k' },
            high: { videoBitrate: '2500k', audioBitrate: '192k' }
        };

        const settings = qualitySettings[quality] || qualitySettings.medium;

        return new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .output(outputPath)
                .videoCodec('libx264')
                .audioCodec('aac')
                .videoBitrate(settings.videoBitrate)
                .audioBitrate(settings.audioBitrate)
                .outputOptions([
                    '-preset fast',
                    '-crf 23',
                    '-movflags +faststart',
                    '-max_muxing_queue_size 1024'
                ])
                .on('end', resolve)
                .on('error', reject)
                .run();
        });
    }
}

module.exports = VideoConverter;