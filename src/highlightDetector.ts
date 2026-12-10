import { GoogleGenAI, FileState } from "@google/genai";
import * as fs from "node:fs";
import * as path from "node:path";
import { detectLocalHighlights } from "./localHighlightDetector";


async function withGeminiRetries<T>(
    operation: () => Promise<T>
): Promise<T> {
    const delays = [2000, 4000, 8000];


    for (let attempt = 0; ; attempt++) {
        try {
            return await operation();
        } catch (error) {
            const details = error as {
                status?: unknown;
                statusCode?: unknown;
                message?: unknown;
            };


            const status = Number(details?.status ?? details?.statusCode);
            const message = error instanceof Error
                ? error.message
                : String(error);


            const retryable =
                [429, 500, 502, 503, 504].includes(status) ||
                /429|500|502|503|504|UNAVAILABLE|RESOURCE_EXHAUSTED|INTERNAL|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT/i.test(message);


            if (!retryable || attempt >= delays.length) {
                throw error;
            }


            const waitMs = delays[attempt]!;
            console.warn(
                `Gemini temporarily unavailable. Retry ${attempt + 1}/${delays.length} in ${waitMs / 1000}s.`
            );


            await new Promise(resolve => setTimeout(resolve, waitMs));
        }
    }
}




export interface VideoHighlight {
    start_seconds: number;
    end_seconds: number;
    reason: string;
    suggested_title: string;
}


async function detectGeminiHighlights(
    inputPath: string,
    durationSeconds: number
): Promise<VideoHighlight[]> {
    const apiKey = process.env.GEMINI_API_KEY;


    if (!apiKey) {
        throw new Error("GEMINI_API_KEY is missing from .env");
    }


    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new Error("Video duration is invalid");
    }


    const videoPath = path.resolve(inputPath);


    if (!fs.existsSync(videoPath)) {
        throw new Error("Video file not found");
    }


    const ai = new GoogleGenAI({ apiKey });


    console.log("Uploading video to Gemini...");


    const videoFile = await ai.files.upload({
        file: videoPath,
        config: { mimeType: "video/mp4" },
    });


    if (!videoFile.uri || !videoFile.mimeType) {
        throw new Error("Gemini upload returned an invalid file reference");
    }


    const videoFileUri = videoFile.uri!;
    const videoMimeType = videoFile.mimeType!;


    if (!videoFile.name) {
        throw new Error("Gemini upload did not return a file name");
    }


    console.log("Waiting for Gemini to finish processing the video...");


    let fileStatus = videoFile;
    const processingDeadline = Date.now() + 120_000;


    while (fileStatus.state !== FileState.ACTIVE) {
        if (fileStatus.state === FileState.FAILED) {
            throw new Error(
                `Gemini video processing failed: ${fileStatus.error?.message || "Unknown error"}`
            );
        }


        if (Date.now() >= processingDeadline) {
            throw new Error("Gemini video processing timed out after 2 minutes");
        }


        await new Promise(resolve => setTimeout(resolve, 2000));


        fileStatus = await withGeminiRetries(() =>
            ai.files.get({ name: videoFile.name! })
        );
    }


    console.log("Gemini video is ready.");




    console.log("Finding the best highlights...");


    const requestContents = [
            {
                role: "user",
                parts: [
                    {
                        fileData: {
                            fileUri: videoFileUri,
                            mimeType: videoMimeType,
                        },
                    },
                    {
                        text: `Act as a careful professional short-form video editor.


Analyse the entire video and identify genuinely worthwhile standalone highlights.


ACCURACY IS MORE IMPORTANT THAN QUANTITY:
- Only describe events clearly visible or audible in the video.
- Never invent people, actions, conversations, reactions, prizes, money, or outcomes.
- Never assume what is inside a box or package unless it is clearly shown.
- Do not turn a question, promise, joke, or claim into a confirmed event.
- Every reason must describe observable evidence.
- Select only interesting moments that make sense as standalone clips.
- Give each clip a clear beginning and ending.
- Avoid overlapping clips.
- Decide the number of clips based on quality, not a forced target.
- Return an empty clips array if there are no worthwhile moments.


Return ONLY valid JSON in this format:


{
  "clips": [
    {
      "start_seconds": 0,
      "end_seconds": 30,
      "reason": "What is clearly visible or audible",
      "suggested_title": "A short accurate title"
    }
  ]
}


Timestamps must be seconds from the beginning of the original video.
The video duration is ${durationSeconds} seconds.
Never invent events or timestamps.`
                    },
                ],
            },
        ];


    const result = await withGeminiRetries(() =>
        ai.models.generateContent({
            model: "gemini-3.8-flash",
            contents: requestContents,
        })
    ).catch(async (primaryError: unknown) => {
        console.warn(
            "Gemini 3.8 Flash failed after retries. Trying Gemini 3.5 Flash-Lite fallback.",
            primaryError instanceof Error ? primaryError.message : String(primaryError)
        );


        return withGeminiRetries(() =>
            ai.models.generateContent({
                model: "gemini-3.5-flash-lite",
                contents: requestContents,
            })
        );
    });


    const responseText = result.text?.trim();


    if (!responseText) {
        throw new Error("Gemini returned an empty highlight response");
    }


    const jsonText = responseText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();


    let parsed: unknown;


    try {
        parsed = JSON.parse(jsonText);
    } catch {
        throw new Error("Gemini returned invalid JSON");
    }


    if (
        typeof parsed !== "object" ||
        parsed === null ||
        !("clips" in parsed) ||
        !Array.isArray(parsed.clips)
    ) {
        throw new Error("Gemini response does not contain a valid clips array");
    }


    const clips: VideoHighlight[] = parsed.clips.map(
        (clip: unknown, index: number) => {
            if (typeof clip !== "object" || clip === null) {
                throw new Error(`Highlight ${index + 1} is invalid`);
            }


            const item = clip as Record<string, unknown>;
            const start = item.start_seconds;
            const end = item.end_seconds;


            if (
                typeof start !== "number" ||
                typeof end !== "number" ||
                !Number.isFinite(start) ||
                !Number.isFinite(end) ||
                start < 0 ||
                end <= start ||
                end > durationSeconds
            ) {
                throw new Error(`Highlight ${index + 1} has invalid timestamps`);
            }


            if (
                typeof item.reason !== "string" ||
                !item.reason.trim() ||
                typeof item.suggested_title !== "string" ||
                !item.suggested_title.trim()
            ) {
                throw new Error(`Highlight ${index + 1} is missing its description or title`);
            }


            return {
                start_seconds: start,
                end_seconds: end,
                reason: item.reason.trim(),
                suggested_title: item.suggested_title.trim(),
            };
        }
    );


    clips.sort((a, b) => a.start_seconds - b.start_seconds);


    for (let i = 1; i < clips.length; i++) {
        const current = clips[i]!;
        const previous = clips[i - 1]!;


        if (current.start_seconds < previous.end_seconds) {
            throw new Error("Gemini returned overlapping highlights");
        }
    }


    console.log(`Validated ${clips.length} highlight(s).`);


    return clips;
}



/**
 * Try Gemini first. If Gemini is unavailable, use the free local FFmpeg
 * scene-detection fallback. Input validation remains mandatory.
 */
export async function detectHighlights(
    inputPath: string,
    durationSeconds: number
): Promise<VideoHighlight[]> {
    const videoPath = path.resolve(inputPath);


    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new Error("Video duration is invalid");
    }


    if (!fs.existsSync(videoPath)) {
        throw new Error("Video file not found");
    }


    const stats = fs.statSync(videoPath);


    if (!stats.isFile() || stats.size <= 0) {
        throw new Error("Video file is empty or invalid");
    }


    try {
        const geminiHighlights = await detectGeminiHighlights(videoPath, durationSeconds);


        if (geminiHighlights.length > 0) {
            return geminiHighlights;
        }


        console.warn("Gemini returned zero highlights. Switching to local FFmpeg fallback.");
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);


        console.warn(
            "Gemini detection unavailable. Switching to local FFmpeg fallback:",
            message
        );
    }


    return await detectLocalHighlights(videoPath, durationSeconds);
}
