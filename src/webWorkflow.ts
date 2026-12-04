import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { prepareHighlights, type PreparedHighlight } from "./highlightUploadPipeline";
import { downloadAndInspectVideo } from "./videoDownloader";
import { inspectVideo } from "./videoProcessor";
import { uploadToYouTubeForUser } from "./youtubeUploader";


const MAX_WEB_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
export const WEB_CHUNK_SIZE = 16 * 1024 * 1024;


export interface WebHighlight extends PreparedHighlight {
    status: "pending" | "uploading" | "approved" | "skipped" | "failed";
    videoUrl?: string;
    error?: string;
}


export interface WebJob {
    id: string;
    userId: string;
    sourceName: string;
    status: "processing" | "ready" | "failed";
    createdAt: string;
    highlights: WebHighlight[];
    error?: string;
}


interface WebUpload {
    id: string;
    userId: string;
    filename: string;
    totalBytes: number;
    directory: string;
    received: Set<number>;
}


const jobs = new Map<string, WebJob>();
const uploads = new Map<string, WebUpload>();


function safeFilename(value: string): string {
    const base = path.basename(value).replace(/[^a-zA-Z0-9._-]/g, "_");
    return base.slice(0, 120) || "video.mp4";
}


export function getWebJob(userId: string, id: string): WebJob | undefined {
    const job = jobs.get(id);
    return job?.userId === userId ? job : undefined;
}


export function createWebJob(userId: string, sourceName: string): WebJob {
    const job: WebJob = {
        id: randomUUID(),
        userId,
        sourceName,
        status: "processing",
        createdAt: new Date().toISOString(),
        highlights: [],
    };


    jobs.set(job.id, job);
    return job;
}


async function processFile(job: WebJob, filePath: string): Promise<void> {
    try {
        const info = await inspectVideo(filePath);
        const highlights = await prepareHighlights(
            filePath,
            info.durationSeconds
        );


        job.highlights = highlights.map((highlight) => ({
            ...highlight,
            status: "pending" as const,
        }));


        job.status = "ready";
    } catch (error) {
        job.status = "failed";
        job.error = error instanceof Error ? error.message : String(error);
        console.error("Website video processing failed:", job.error);
    }
}


export function startWebFileJob(
    userId: string,
    filePath: string,
    sourceName: string
): WebJob {
    const job = createWebJob(userId, sourceName);
    void processFile(job, filePath);
    return job;
}


export function startWebLinkJob(userId: string, url: string): WebJob {
    const job = createWebJob(userId, url);


    void (async () => {
        try {
            const videoInfo = await downloadAndInspectVideo(url, 2 * 1024 * 1024 * 1024);
            await processFile(job, videoInfo.filePath);
        } catch (error) {
            job.status = "failed";
            job.error = error instanceof Error ? error.message : String(error);
            console.error("Website link processing failed:", job.error);
        }
    })();


    return job;
}


export async function approveWebHighlight(
    userId: string,
    jobId: string,
    index: number
): Promise<string> {
    const job = jobs.get(jobId);
    if (job?.userId !== userId) {
        throw new Error("Job not found");
    }
    const highlight = job?.highlights[index];


    if (!job || !highlight) {
        throw new Error("Highlight not found");
    }


    if (highlight.status !== "pending" && highlight.status !== "failed") {
        throw new Error("This highlight has already been handled");
    }


    highlight.status = "uploading";
    delete highlight.error;


    try {
        const result = await uploadToYouTubeForUser(
            userId,
            highlight.filePath,
            highlight.title,
            `AI-selected video highlight.\n\n${highlight.reason}`
        );


        highlight.status = "approved";
        highlight.videoUrl = result.videoUrl;
        return result.videoUrl;
    } catch (error) {
        highlight.status = "failed";
        highlight.error = error instanceof Error ? error.message : String(error);
        throw error;
    }
}


export function skipWebHighlight(userId: string, jobId: string, index: number): void {
    const job = jobs.get(jobId);
    if (job?.userId !== userId) {
        throw new Error("Job not found");
    }
    const highlight = job?.highlights[index];


    if (!job || !highlight) {
        throw new Error("Highlight not found");
    }


    if (highlight.status !== "pending" && highlight.status !== "failed") {
        throw new Error("This highlight has already been handled");
    }


    highlight.status = "skipped";
}


export async function createWebUpload(
    userId: string,
    filename: string,
    totalBytes: number
): Promise<{ id: string; chunkSize: number }> {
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


    const id = randomUUID();
    const directory = path.join(process.cwd(), "uploads", "users", userId, "web-chunks", id);


    await fs.mkdir(directory, { recursive: true });


    uploads.set(id, {
        id,
        userId,
        filename: safeFilename(filename),
        totalBytes,
        directory,
        received: new Set<number>(),
    });


    return { id, chunkSize: WEB_CHUNK_SIZE };
}


export async function saveWebUploadChunk(
    userId: string,
    uploadId: string,
    part: number,
    data: Buffer
): Promise<void> {
    const upload = uploads.get(uploadId);


    if (!upload || upload.userId !== userId) {
        throw new Error("Upload session not found or expired");
    }


    const totalParts = Math.ceil(upload.totalBytes / WEB_CHUNK_SIZE);


    if (!Number.isSafeInteger(part) || part < 0 || part >= totalParts) {
        throw new Error("Invalid upload chunk number");
    }


    const expectedSize = part === totalParts - 1
        ? upload.totalBytes - part * WEB_CHUNK_SIZE
        : WEB_CHUNK_SIZE;


    if (data.length !== expectedSize) {
        throw new Error("Upload chunk has an unexpected size");
    }


    if (upload.received.has(part)) {
        throw new Error("This upload chunk was already received");
    }


    await fs.writeFile(
        path.join(upload.directory, `${part}.part`),
        data,
        { flag: "wx" }
    );


    upload.received.add(part);
}


export async function finishWebUpload(userId: string, uploadId: string): Promise<string> {
    const upload = uploads.get(uploadId);


    if (!upload || upload.userId !== userId) {
        throw new Error("Upload session not found or expired");
    }


    const totalParts = Math.ceil(upload.totalBytes / WEB_CHUNK_SIZE);


    if (upload.received.size !== totalParts) {
        throw new Error("Some upload chunks are still missing");
    }


    const outputDirectory = path.join(
        process.cwd(),
        "uploads",
        "users",
        userId,
        `web-${uploadId}`
    );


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
                const result = await output.write(
                    chunk,
                    offset,
                    chunk.length - offset,
                    position
                );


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
    } catch (error) {
        await output.close();
        await fs.rm(outputDirectory, { recursive: true, force: true });
        throw error;
    }


    await output.close();
    await fs.rm(upload.directory, { recursive: true, force: true });
    uploads.delete(uploadId);


    return outputPath;
}


export function getWebHighlightPath(
    userId: string,
    jobId: string,
    index: number
): string | undefined {
    const job = jobs.get(jobId);
    if (!job || job.userId !== userId) return undefined;
    return job.highlights[index]?.filePath;
}
