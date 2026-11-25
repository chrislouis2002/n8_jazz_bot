import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";


const execFileAsync = promisify(execFile);


const FFMPEG_PATH = path.join(
    process.cwd(),
    "tools",
    "ffmpeg",
    "ffmpeg"
);


export interface LocalVideoHighlight {
    start_seconds: number;
    end_seconds: number;
    reason: string;
    suggested_title: string;
}


interface SceneChange {
    time: number;
    score: number;
}


interface SceneCluster {
    events: SceneChange[];
}


const SCENE_THRESHOLD = 15;
const CLUSTER_GAP_SECONDS = 35;
const CLIP_LENGTH_SECONDS = 45;
const MAX_CANDIDATES = 8;


function formatTimestamp(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60);


    return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}


export async function detectLocalHighlights(
    inputPath: string,
    durationSeconds: number
): Promise<LocalVideoHighlight[]> {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new Error("Local fallback received an invalid video duration");
    }


    const videoPath = path.resolve(inputPath);
    const stats = await fs.stat(videoPath);


    if (!stats.isFile() || stats.size <= 0) {
        throw new Error("Local fallback received an empty or invalid video");
    }


    console.log("Starting free local FFmpeg scene detection...");


    const result = await execFileAsync(
        FFMPEG_PATH,
        [
            "-hide_banner",
            "-loglevel", "info",
            "-i", videoPath,
            "-vf", `scdet=threshold=${SCENE_THRESHOLD}`,
            "-an",
            "-f", "null",
            "-",
        ],
        {
            timeout: 900000,
            maxBuffer: 8 * 1024 * 1024,
        }
    );


    const output = `${result.stdout}\n${result.stderr}`;
    const changes: SceneChange[] = [];


    const pattern =
        /lavfi\.scd\.score:\s*([\d.]+),\s*lavfi\.scd\.time:\s*([\d.]+)/g;


    for (const match of output.matchAll(pattern)) {
        const score = Number(match[1]);
        const time = Number(match[2]);


        if (
            Number.isFinite(score) &&
            Number.isFinite(time) &&
            time >= 0 &&
            time < durationSeconds
        ) {
            changes.push({ time, score });
        }
    }


    if (changes.length === 0) {
        console.log("Local fallback found no significant scene changes.");
        return [];
    }


    changes.sort((a, b) => a.time - b.time);


    const clusters: SceneCluster[] = [];


    for (const change of changes) {
        const currentCluster = clusters[clusters.length - 1];


        if (
            currentCluster &&
            change.time -
                currentCluster.events[currentCluster.events.length - 1]!.time
                <= CLUSTER_GAP_SECONDS
        ) {
            currentCluster.events.push(change);
        } else {
            clusters.push({ events: [change] });
        }
    }


    const candidates = clusters.map(cluster => {
        const strongest = cluster.events.reduce((best, event) =>
            event.score > best.score ? event : best
        );


        const clipLength = Math.min(
            CLIP_LENGTH_SECONDS,
            durationSeconds
        );


        const start = Math.max(
            0,
            Math.min(
                strongest.time - 15,
                durationSeconds - clipLength
            )
        );


        const end = Math.min(
            durationSeconds,
            start + clipLength
        );


        return {
            start_seconds: Number(start.toFixed(2)),
            end_seconds: Number(end.toFixed(2)),
            score: strongest.score,
            eventTime: strongest.time,
        };
    });


    candidates.sort((a, b) => b.score - a.score);


    const selected: typeof candidates = [];


    for (const candidate of candidates) {
        const overlaps = selected.some(existing =>
            candidate.start_seconds < existing.end_seconds &&
            candidate.end_seconds > existing.start_seconds
        );


        if (!overlaps) {
            selected.push(candidate);
        }


        if (selected.length >= MAX_CANDIDATES) {
            break;
        }
    }


    selected.sort((a, b) => a.start_seconds - b.start_seconds);


    const highlights = selected.map(candidate => ({
        start_seconds: candidate.start_seconds,
        end_seconds: candidate.end_seconds,
        reason:
            `Local visual fallback: FFmpeg detected a scene change ` +
            `with a score of ${candidate.score.toFixed(1)} near ` +
            `${formatTimestamp(candidate.eventTime)}. ` +
            "This is a visual candidate, not a confirmed meaningful moment.",
        suggested_title:
            `Visual moment at ${formatTimestamp(candidate.eventTime)}`,
    }));


    console.log(
        `Local fallback detected ${changes.length} scene changes, ` +
        `grouped them into ${clusters.length} clusters, and selected ` +
        `${highlights.length} candidate clip(s).`
    );


    return highlights;
}
