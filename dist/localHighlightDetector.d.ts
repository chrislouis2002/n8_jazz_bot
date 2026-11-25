export interface LocalVideoHighlight {
    start_seconds: number;
    end_seconds: number;
    reason: string;
    suggested_title: string;
}
export declare function detectLocalHighlights(inputPath: string, durationSeconds: number): Promise<LocalVideoHighlight[]>;
//# sourceMappingURL=localHighlightDetector.d.ts.map