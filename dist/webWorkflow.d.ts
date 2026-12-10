import { type PreparedHighlight } from "./highlightUploadPipeline";
export declare const WEB_CHUNK_SIZE: number;
export interface WebHighlight extends PreparedHighlight {
    status: "pending" | "uploading" | "approved" | "skipped" | "failed";
    originalStatus: "pending" | "uploading" | "approved" | "failed";
    shortStatus: "pending" | "uploading" | "approved" | "failed";
    originalVideoUrl?: string;
    shortVideoUrl?: string;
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
export declare function getWebJob(userId: string, id: string): WebJob | undefined;
export declare function createWebJob(userId: string, sourceName: string): WebJob;
export declare function startWebFileJob(userId: string, filePath: string, sourceName: string): WebJob;
export declare function startWebLinkJob(userId: string, url: string): WebJob;
export declare function approveWebHighlight(userId: string, jobId: string, index: number, variant?: "original" | "short"): Promise<string>;
export declare function skipWebHighlight(userId: string, jobId: string, index: number): void;
export declare function createWebUpload(userId: string, filename: string, totalBytes: number): Promise<{
    id: string;
    chunkSize: number;
}>;
export declare function saveWebUploadChunk(userId: string, uploadId: string, part: number, data: Buffer): Promise<void>;
export declare function finishWebUpload(userId: string, uploadId: string): Promise<string>;
export declare function getWebHighlightPath(userId: string, jobId: string, index: number, variant?: "original" | "short"): string | undefined;
//# sourceMappingURL=webWorkflow.d.ts.map