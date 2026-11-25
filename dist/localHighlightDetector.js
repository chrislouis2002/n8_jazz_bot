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
exports.detectLocalHighlights = detectLocalHighlights;
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_util_1 = require("node:util");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
const FFMPEG_PATH = path.join(process.cwd(), "tools", "ffmpeg", "ffmpeg");
const SCENE_THRESHOLD = 15;
const CLUSTER_GAP_SECONDS = 35;
const CLIP_LENGTH_SECONDS = 45;
const MAX_CANDIDATES = 8;
function formatTimestamp(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60);
    return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}
async function detectLocalHighlights(inputPath, durationSeconds) {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new Error("Local fallback received an invalid video duration");
    }
    const videoPath = path.resolve(inputPath);
    const stats = await fs.stat(videoPath);
    if (!stats.isFile() || stats.size <= 0) {
        throw new Error("Local fallback received an empty or invalid video");
    }
    console.log("Starting free local FFmpeg scene detection...");
    const result = await execFileAsync(FFMPEG_PATH, [
        "-hide_banner",
        "-loglevel", "info",
        "-i", videoPath,
        "-vf", `scdet=threshold=${SCENE_THRESHOLD}`,
        "-an",
        "-f", "null",
        "-",
    ], {
        timeout: 900000,
        maxBuffer: 8 * 1024 * 1024,
    });
    const output = `${result.stdout}\n${result.stderr}`;
    const changes = [];
    const pattern = /lavfi\.scd\.score:\s*([\d.]+),\s*lavfi\.scd\.time:\s*([\d.]+)/g;
    for (const match of output.matchAll(pattern)) {
        const score = Number(match[1]);
        const time = Number(match[2]);
        if (Number.isFinite(score) &&
            Number.isFinite(time) &&
            time >= 0 &&
            time < durationSeconds) {
            changes.push({ time, score });
        }
    }
    if (changes.length === 0) {
        console.log("Local fallback found no significant scene changes.");
        return [];
    }
    changes.sort((a, b) => a.time - b.time);
    const clusters = [];
    for (const change of changes) {
        const currentCluster = clusters[clusters.length - 1];
        if (currentCluster &&
            change.time -
                currentCluster.events[currentCluster.events.length - 1].time
                <= CLUSTER_GAP_SECONDS) {
            currentCluster.events.push(change);
        }
        else {
            clusters.push({ events: [change] });
        }
    }
    const candidates = clusters.map(cluster => {
        const strongest = cluster.events.reduce((best, event) => event.score > best.score ? event : best);
        const clipLength = Math.min(CLIP_LENGTH_SECONDS, durationSeconds);
        const start = Math.max(0, Math.min(strongest.time - 15, durationSeconds - clipLength));
        const end = Math.min(durationSeconds, start + clipLength);
        return {
            start_seconds: Number(start.toFixed(2)),
            end_seconds: Number(end.toFixed(2)),
            score: strongest.score,
            eventTime: strongest.time,
        };
    });
    candidates.sort((a, b) => b.score - a.score);
    const selected = [];
    for (const candidate of candidates) {
        const overlaps = selected.some(existing => candidate.start_seconds < existing.end_seconds &&
            candidate.end_seconds > existing.start_seconds);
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
        reason: `Local visual fallback: FFmpeg detected a scene change ` +
            `with a score of ${candidate.score.toFixed(1)} near ` +
            `${formatTimestamp(candidate.eventTime)}. ` +
            "This is a visual candidate, not a confirmed meaningful moment.",
        suggested_title: `Visual moment at ${formatTimestamp(candidate.eventTime)}`,
    }));
    console.log(`Local fallback detected ${changes.length} scene changes, ` +
        `grouped them into ${clusters.length} clusters, and selected ` +
        `${highlights.length} candidate clip(s).`);
    return highlights;
}
//# sourceMappingURL=localHighlightDetector.js.map