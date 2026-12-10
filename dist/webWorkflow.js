"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.WEB_CHUNK_SIZE = void 0;
exports.getWebJob = getWebJob;
exports.createWebJob = createWebJob;
exports.startWebFileJob = startWebFileJob;
exports.startWebLinkJob = startWebLinkJob;
exports.approveWebHighlight = approveWebHighlight;
exports.skipWebHighlight = skipWebHighlight;
exports.createWebUpload = createWebUpload;
exports.saveWebUploadChunk = saveWebUploadChunk;
exports.finishWebUpload = finishWebUpload;
exports.getWebHighlightPath = getWebHighlightPath;
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_crypto_1 = require("node:crypto");
const highlightUploadPipeline_1 = require("./highlightUploadPipeline");
const videoDownloader_1 = require("./videoDownloader");
const videoProcessor_1 = require("./videoProcessor");
const youtubeUploader_1 = require("./youtubeUploader");
const MAX_WEB_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
exports.WEB_CHUNK_SIZE = 16 * 1024 * 1024;
const jobs = new Map();
const uploads = new Map();
function safeFilename(value) {
    const base = path.basename(value).replace(/[^a-zA-Z0-9._-]/g, "_");
    return base.slice(0, 120) || "video.mp4";
}
function getWebJob(userId, id) {
    const job = jobs.get(id);
    return job?.userId === userId ? job : undefined;
}
function createWebJob(userId, sourceName) {
    const job = {
        id: (0, node_crypto_1.randomUUID)(),
        userId,
        sourceName,
        status: "processing",
        createdAt: new Date().toISOString(),
        highlights: [],
    };
    jobs.set(job.id, job);
    return job;
}
async function processFile(job, filePath) {
    try {
        const info = await (0, videoProcessor_1.inspectVideo)(filePath);
        const highlights = await (0, highlightUploadPipeline_1.prepareHighlights)(filePath, info.durationSeconds);
        job.highlights = highlights.map((highlight) => ({
            ...highlight,
            status: "pending",
            originalStatus: "pending",
            shortStatus: "pending",
        }));
        job.status = "ready";
    }
    catch (error) {
        job.status = "failed";
        job.error = error instanceof Error ? error.message : String(error);
        console.error("Website video processing failed:", job.error);
    }
}
function startWebFileJob(userId, filePath, sourceName) {
    const job = createWebJob(userId, sourceName);
    void processFile(job, filePath);
    return job;
}
function startWebLinkJob(userId, url) {
    const job = createWebJob(userId, url);
    void (async () => {
        try {
            const videoInfo = await (0, videoDownloader_1.downloadAndInspectVideo)(url, 2 * 1024 * 1024 * 1024);
            await processFile(job, videoInfo.filePath);
        }
        catch (error) {
            job.status = "failed";
            job.error = error instanceof Error ? error.message : String(error);
            console.error("Website link processing failed:", job.error);
        }
    })();
    return job;
}
async function approveWebHighlight(userId, jobId, index, variant = "original") {
    const job = jobs.get(jobId);
    if (job?.userId !== userId) {
        throw new Error("Job not found");
    }
    const highlight = job.highlights[index];
    if (!highlight) {
        throw new Error("Highlight not found");
    }
    const variantStatus = variant === "original"
        ? highlight.originalStatus
        : highlight.shortStatus;
    if (variantStatus !== "pending" && variantStatus !== "failed") {
        throw new Error(`The ${variant} version has already been handled`);
    }
    if (highlight.status === "skipped") {
        throw new Error("This highlight has been skipped");
    }
    if (variant === "original") {
        highlight.originalStatus = "uploading";
    }
    else {
        highlight.shortStatus = "uploading";
    }
    highlight.status = "uploading";
    delete highlight.error;
    try {
        const result = await (0, youtubeUploader_1.uploadToYouTubeForUser)(userId, variant === "original" ? highlight.originalFilePath : highlight.filePath, highlight.title, `AI-selected video highlight.\\n\\n${highlight.reason}`);
        if (variant === "original") {
            highlight.originalStatus = "approved";
            highlight.originalVideoUrl = result.videoUrl;
        }
        else {
            highlight.shortStatus = "approved";
            highlight.shortVideoUrl = result.videoUrl;
        }
        highlight.status = "pending";
        if (highlight.originalStatus === "approved" &&
            highlight.shortStatus === "approved") {
            highlight.status = "approved";
        }
        return result.videoUrl;
    }
    catch (error) {
        if (variant === "original") {
            highlight.originalStatus = "failed";
        }
        else {
            highlight.shortStatus = "failed";
        }
        highlight.status = "pending";
        highlight.error = error instanceof Error ? error.message : String(error);
        throw error;
    }
}
function skipWebHighlight(userId, jobId, index) {
    const job = jobs.get(jobId);
    if (job?.userId !== userId) {
        throw new Error("Job not found");
    }
    const highlight = job.highlights[index];
    if (!highlight) {
        throw new Error("Highlight not found");
    }
    if (highlight.status === "uploading" ||
        highlight.originalStatus === "uploading" ||
        highlight.shortStatus === "uploading" ||
        highlight.originalStatus === "approved" ||
        highlight.shortStatus === "approved") {
        throw new Error("This highlight cannot be skipped after publishing has started");
    }
    highlight.status = "skipped";
}
async function createWebUpload(userId, filename, totalBytes) {
    if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) {
        throw new Error("Invalid video file size");
    }
    if (totalBytes > MAX_WEB_VIDEO_BYTES) {
        throw new Error("Video exceeds the 2 GB per-file limit");
    }
    const extension = path.extname(filename).toLowerCase();
    const allowed = [".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"];
    if (!allowed.includes(extension)) {
        throw new Error("Unsupported video format");
    }
    const id = (0, node_crypto_1.randomUUID)();
    const directory = path.join(process.cwd(), "uploads", "users", userId, "web-chunks", id);
    await fs.mkdir(directory, { recursive: true });
    uploads.set(id, {
        id,
        userId,
        filename: safeFilename(filename),
        totalBytes,
        directory,
        received: new Set(),
    });
    return { id, chunkSize: exports.WEB_CHUNK_SIZE };
}
async function saveWebUploadChunk(userId, uploadId, part, data) {
    const upload = uploads.get(uploadId);
    if (!upload || upload.userId !== userId) {
        throw new Error("Upload session not found or expired");
    }
    const totalParts = Math.ceil(upload.totalBytes / exports.WEB_CHUNK_SIZE);
    if (!Number.isSafeInteger(part) || part < 0 || part >= totalParts) {
        throw new Error("Invalid upload chunk number");
    }
    const expectedSize = part === totalParts - 1
        ? upload.totalBytes - part * exports.WEB_CHUNK_SIZE
        : exports.WEB_CHUNK_SIZE;
    if (data.length !== expectedSize) {
        throw new Error("Upload chunk has an unexpected size");
    }
    if (upload.received.has(part)) {
        throw new Error("This upload chunk was already received");
    }
    await fs.writeFile(path.join(upload.directory, `${part}.part`), data, { flag: "wx" });
    upload.received.add(part);
}
async function finishWebUpload(userId, uploadId) {
    const upload = uploads.get(uploadId);
    if (!upload || upload.userId !== userId) {
        throw new Error("Upload session not found or expired");
    }
    const totalParts = Math.ceil(upload.totalBytes / exports.WEB_CHUNK_SIZE);
    if (upload.received.size !== totalParts) {
        throw new Error("Some upload chunks are still missing");
    }
    const outputDirectory = path.join(process.cwd(), "uploads", "users", userId, `web-${uploadId}`);
    await fs.mkdir(outputDirectory, { recursive: true });
    const outputPath = path.join(outputDirectory, upload.filename);
    const output = await fs.open(outputPath, "w");
    try {
        let position = 0;
        for (let part = 0; part < totalParts; part++) {
            const chunkPath = path.join(upload.directory, `${part}.part`);
            const chunk = await fs.readFile(chunkPath);
            let offset = 0;
            while (offset < chunk.length) {
                const result = await output.write(chunk, offset, chunk.length - offset, position);
                if (result.bytesWritten <= 0) {
                    throw new Error("Could not assemble uploaded video");
                }
                offset += result.bytesWritten;
                position += result.bytesWritten;
            }
        }
        if (position !== upload.totalBytes) {
            throw new Error("Assembled video size does not match");
        }
    }
    catch (error) {
        await output.close();
        await fs.rm(outputDirectory, { recursive: true, force: true });
        throw error;
    }
    await output.close();
    await fs.rm(upload.directory, { recursive: true, force: true });
    uploads.delete(uploadId);
    return outputPath;
}
function getWebHighlightPath(userId, jobId, index, variant = "short") {
    const job = jobs.get(jobId);
    if (!job || job.userId !== userId)
        return undefined;
    const highlight = job.highlights[index];
    if (!highlight)
        return undefined;
    return variant === "original" ? highlight.originalFilePath : highlight.filePath;
}
//# sourceMappingURL=webWorkflow.js.map