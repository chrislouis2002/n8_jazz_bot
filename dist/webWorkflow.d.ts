import { type PreparedHighlight } from "./highlightUploadPipeline";
export declare const WEB_CHUNK_SIZE: number;
export interface WebHighlight extends PreparedHighlight {
    status: "pending" | "uploading" | "approved" | "skipped" | "failed";
    videoUrl?: string;
    error?: string;
}
export interface WebJob {
    id: string;
    sourceName: string;
    status: "processing" | "ready" | "failed";
    createdAt: string;
    highlights: WebHighlight[];
    error?: string;
}
export declare function getWebJob(id: string): WebJob | undefined;
export declare function createWebJob(sourceName: string): WebJob;
export declare function startWebFileJob(filePath: string, sourceName: string): WebJob;
export declare function startWebLinkJob(url: string): WebJob;
export declare function approveWebHighlight(jobId: string, index: number): Promise<string>;
export declare function skipWebHighlight(jobId: string, index: number): void;
export declare function createWebUpload(filename: string, totalBytes: number): Promise<{
    id: string;
    chunkSize: number;
}>;
export declare function saveWebUploadChunk(uploadId: string, part: number, data: Buffer): Promise<void>;
export declare function finishWebUpload(uploadId: string): Promise<string>;
export declare function getWebHighlightPath(jobId: string, index: number): string | undefined;
//# sourceMappingURL=webWorkflow.d.ts.map