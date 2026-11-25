export interface VideoHighlight {
    start_seconds: number;
    end_seconds: number;
    reason: string;
    suggested_title: string;
}
/**
 * Try Gemini first. If Gemini is unavailable, use the free local FFmpeg
 * scene-detection fallback. Input validation remains mandatory.
 */
export declare function detectHighlights(inputPath: string, durationSeconds: number): Promise<VideoHighlight[]>;
//# sourceMappingURL=highlightDetector.d.ts.map