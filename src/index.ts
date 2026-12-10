import express from "express";
import "dotenv/config";
import bot from "./bot";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { inspectVideo } from "./videoProcessor";
import { processHighlightsForChat } from "./highlightWorkflow";
import { downloadAndInspectVideo } from "./videoDownloader";
import { registerUser, loginUser, getUserFromSession, logoutUser } from "./authStore";
import {
    getYouTubeAuthorizationUrl,
    completeYouTubeAuthorization,
    isYouTubeConnected,
    disconnectYouTube,
} from "./youtubeOAuth";
import {
    startWebFileJob,
    startWebLinkJob,
    createWebUpload,
    saveWebUploadChunk,
    finishWebUpload,
    getWebJob,
    approveWebHighlight,
    skipWebHighlight,
    getWebHighlightPath,
} from "./webWorkflow";


const PORT = process.env.PORT || 3000;
const app = express();


const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const uploadsRoot = path.join(process.cwd(), "uploads");



async function sendTelegramFeedback(chatId: number, message: string): Promise<void> {
    try {
        await bot.sendMessage(chatId, message);
    } catch (error) {
        console.error("Could not send Telegram feedback:", error);
    }
}



function getTelegramChatId(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isSafeInteger(value)) {
        return value;
    }


    if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
        const parsed = Number(value.trim());


        if (Number.isSafeInteger(parsed)) {
            return parsed;
        }
    }


    return undefined;
}




function formatVideoReport(
    videoInfo: Awaited<ReturnType<typeof inspectVideo>>
): string {
    const totalSeconds = Math.floor(videoInfo.durationSeconds);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;


    const duration = hours > 0
        ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
        : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;


    const format = path.extname(videoInfo.filePath)
        .replace(".", "")
        .toUpperCase() || "Unknown";


    const sizeMB = (videoInfo.fileSizeBytes / (1024 * 1024)).toFixed(2);


    return [
        "✅ Video downloaded and inspected successfully!",
        "",
        `�� Resolution: ${videoInfo.width} × ${videoInfo.height}`,
        `📱 Orientation: ${videoInfo.orientation}`,
        `⏱ Duration: ${duration}`,
        `🎞 Frame rate: ${videoInfo.frameRate.toFixed(2)} FPS`,
        `🎬 Video codec: ${videoInfo.videoCodec}`,
        `📦 Format: ${format}`,
        `💾 File size: ${sizeMB} MB`,
        "",
        "Your video is ready for the next processing stage."
    ].join("\n");
}


app.use(express.json());


// Website home page
app.get("/", (_req, res) => {
    res.sendFile(path.join(process.cwd(), "public", "index.html"));
});


// Telegram webhook
app.post("/webhook", (req, res) => {
    const message = req.body?.message;
    const messageText =
        message?.text || message?.caption || "";


    const hasVideo = Boolean(message?.video);


    console.log(
        "Telegram webhook received:",
        messageText || (hasVideo ? "Video upload" : "Non-text update")
    );


    bot.processUpdate(req.body);


    const chatId = message?.chat?.id;


    if (typeof chatId === "number" && Number.isSafeInteger(chatId)) {
        if (hasVideo) {
            void sendTelegramFeedback(
                chatId,
                "Video received! I'm downloading and inspecting your file. I'll send you the results shortly."
            );
        } else if (/https?:\/\/\S+/i.test(messageText)) {
            void sendTelegramFeedback(
                chatId,
                "Link received! I'm downloading and inspecting your video. I'll send you the results shortly."
            );
        }
    }


    // Acknowledge Telegram immediately
    res.sendStatus(200);


    // Forward ordinary messages and video uploads to n8n
    if (
        (messageText.trim() && !messageText.trim().startsWith("/")) ||
        hasVideo
    ) {
        fetch("http://localhost:5678/webhook/telegram", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(req.body),
        })
            .then((response) => {
                if (!response.ok) {
                    console.error(
                        "n8n forwarding failed:",
                        response.status
                    );
                } else {
                    console.log("Message successfully forwarded to n8n!");
                }
            })
            .catch((error) => {
                console.error("Could not reach n8n:", error);
            });
    }
});


// Protected video-link endpoint for n8n
app.post("/process-link", async (req, res) => {
    const suppliedSecret = req.headers["x-upload-secret"];
    const expectedSecret = process.env.UPLOAD_SECRET;


    if (
        !expectedSecret ||
        typeof suppliedSecret !== "string" ||
        suppliedSecret !== expectedSecret
    ) {
        return res.status(401).json({
            success: false,
            error: "Unauthorized",
        });
    }


    const chatId = getTelegramChatId(req.body?.chat_id);
    const videoUrl = req.body?.url;


    if (typeof videoUrl !== "string" || !videoUrl.trim()) {
        if (chatId !== undefined) {
            await sendTelegramFeedback(
                chatId,
                "❌ I couldn't process your request because the video link is missing. Please send a valid video link."
            );
        }


        return res.status(400).json({
            success: false,
            error: "A video URL is required",
        });
    }


    try {
        const videoInfo = await downloadAndInspectVideo(videoUrl);


        if (chatId !== undefined) {
            await sendTelegramFeedback(
                chatId,
                formatVideoReport(videoInfo)
            );
        }


        const workflowResult = chatId !== undefined
            ? await processHighlightsForChat(
                videoInfo.filePath,
                videoInfo.durationSeconds,
                chatId
            )
            : undefined;


        return res.status(200).json({
            success: true,
            message: "Video downloaded, inspected, and highlight processing completed.",
            videoInfo,
            workflowResult,
        });
    } catch (error) {
        const message = error instanceof Error
            ? error.message
            : String(error);


        console.error("Video link processing failed:", message);


        if (chatId !== undefined) {
            await sendTelegramFeedback(
                chatId,
                `❌ I couldn't download or inspect this video.\n\nReason: ${message.slice(0, 700)}\n\nPlease check the link and try again.`
            );
        }


        return res.status(500).json({
            success: false,
            error: message,
        });
    }
});




// Protected Telegram video download endpoint for n8n
app.post("/process-telegram-video", async (req, res) => {
    const suppliedSecret = req.headers["x-upload-secret"];
    const expectedSecret = process.env.UPLOAD_SECRET;


    if (
        !expectedSecret ||
        typeof suppliedSecret !== "string" ||
        suppliedSecret !== expectedSecret
    ) {
        return res.status(401).json({
            success: false,
            error: "Unauthorized",
        });
    }


    const fileId = req.body?.file_id;
    const chatId = getTelegramChatId(req.body?.chat_id);


    if (
        typeof fileId !== "string" ||
        !fileId.trim() ||
        fileId.length > 1024
    ) {
        return res.status(400).json({
            success: false,
            error: "A valid Telegram file_id is required",
        });
    }


    let tempDir: string | undefined;


    try {
        // Ask Telegram for the file information
        const fileInfo = await bot.getFile(fileId);


        if (
            typeof fileInfo.file_size !== "number" ||
            fileInfo.file_size <= 0
        ) {
            return res.status(400).json({
                success: false,
                error: "Telegram did not provide a valid file size",
            });
        }


        // Reject oversized videos before downloading
        if (fileInfo.file_size > MAX_VIDEO_BYTES) {
            return res.status(413).json({
                success: false,
                error: "Video exceeds the 20 MB download limit",
            });
        }


        await fs.mkdir(uploadsRoot, { recursive: true });


        // Give each video its own folder to prevent filename collisions
        tempDir = await fs.mkdtemp(
            path.join(uploadsRoot, "telegram-")
        );


        const savedPath = await bot.downloadFile(fileId, tempDir);


        const resolvedDir = path.resolve(tempDir);
        const resolvedFile = path.resolve(savedPath);


        if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
            throw new Error("Downloaded file path failed validation");
        }


        const stats = await fs.stat(resolvedFile);


        if (!stats.isFile() || stats.size <= 0) {
            throw new Error("Downloaded file is empty or invalid");
        }


        // Check the actual downloaded size too
        if (stats.size > MAX_VIDEO_BYTES) {
            await fs.rm(tempDir, { recursive: true, force: true });
            tempDir = undefined;


            return res.status(413).json({
                success: false,
                error: "Downloaded video exceeds the 20 MB limit",
            });
        }


        console.log("Telegram video downloaded:", resolvedFile);


        const videoInfo = await inspectVideo(resolvedFile);
        console.log("Telegram video metadata:", videoInfo);


        if (chatId !== undefined) {
            await sendTelegramFeedback(chatId, formatVideoReport(videoInfo));
        }


        const workflowResult = chatId !== undefined
            ? await processHighlightsForChat(
                resolvedFile,
                videoInfo.durationSeconds,
                chatId
            )
            : undefined;


        return res.status(202).json({
            success: true,
            message: "Telegram video downloaded and inspected successfully.",
            filePath: resolvedFile,
            sizeBytes: stats.size,
            videoInfo,
            workflowResult,
        });


    } catch (error) {
        console.error("Telegram video download failed:", error);


        if (tempDir) {
            await fs.rm(tempDir, {
                recursive: true,
                force: true,
            }).catch(() => undefined);
        }


        if (chatId !== undefined) {
            const reason = error instanceof Error ? error.message : String(error);
            await sendTelegramFeedback(
                chatId,
                `❌ I could not download or inspect your video.\n\nReason: ${reason.slice(0, 500)}\n\nPlease try again.`
            );
        }


        return res.status(500).json({
            success: false,
            error: "Could not download the Telegram video",
        });
    }
});



// Individual website accounts and persistent sessions.
async function requireWebSession(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
): Promise<void> {
    try {
        const header = req.headers.authorization || "";
        if (!header.startsWith("Bearer ")) {
            res.status(401).json({ success: false, error: "Please sign in again." });
            return;
        }


        const user = await getUserFromSession(header.slice(7));
        if (!user) {
            res.status(401).json({ success: false, error: "Please sign in again." });
            return;
        }


        res.locals.user = user;
        next();
    } catch (error) {
        console.error("Session verification failed:", error);
        res.status(500).json({ success: false, error: "Could not verify your session." });
    }
}




// Register a new account
app.post("/api/register", async (req, res) => {
    try {
        const { email, password } = req.body ?? {};
        if (typeof email !== "string" || typeof password !== "string") {
            return res.status(400).json({ success: false, error: "Enter your email and password." });
        }


        const result = await registerUser(email, password);
        return res.status(201).json({ success: true, ...result });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error instanceof Error ? error.message : "Registration failed."
        });
    }
});




// Log in to an existing account
app.post("/api/login", async (req, res) => {
    try {
        const { email, password } = req.body ?? {};
        if (typeof email !== "string" || typeof password !== "string") {
            return res.status(400).json({ success: false, error: "Enter your email and password." });
        }


        const result = await loginUser(email, password);
        return res.json({ success: true, ...result });
    } catch (error) {
        return res.status(401).json({
            success: false,
            error: error instanceof Error ? error.message : "Login failed."
        });
    }
});




// Return the currently signed-in account
app.get("/api/me", requireWebSession, (req, res) => {
    return res.json({ success: true, user: res.locals.user });
});



// Log out and revoke the current session
app.post("/api/logout", requireWebSession, async (req, res) => {
    const token = (req.headers.authorization || "").slice(7);
    await logoutUser(token);
    return res.json({ success: true });
});


// Start connecting the signed-in user's YouTube account.
app.get("/api/youtube/connect", requireWebSession, async (req, res) => {
    try {
        const url = await getYouTubeAuthorizationUrl(res.locals.user.id);
        return res.json({ success: true, url });
    } catch (error) {
        console.error("Could not start YouTube authorization:", error);
        return res.status(500).json({
            success: false,
            error: "Could not start YouTube connection."
        });
    }
});




// Google redirects here after the user approves access.
app.get("/api/youtube/callback", async (req, res) => {
    const code = req.query.code;
    const state = req.query.state;


    if (typeof code !== "string" || typeof state !== "string") {
        return res.status(400).send("YouTube connection was not completed. Please return to ClipForge and try again.");
    }


    try {
        await completeYouTubeAuthorization(code, state);
        return res.redirect("/?youtube=connected");
    } catch (error) {
        console.error("YouTube authorization failed:", error);
        return res.status(400).send(
            error instanceof Error
                ? error.message
                : "YouTube connection failed. Please return to ClipForge and try again."
        );
    }
});




// Check whether the signed-in user has connected YouTube.
app.get("/api/youtube/status", requireWebSession, async (req, res) => {
    try {
        const connected = await isYouTubeConnected(res.locals.user.id);
        return res.json({ success: true, connected });
    } catch (error) {
        console.error("Could not check YouTube connection:", error);
        return res.status(500).json({
            success: false,
            error: "Could not check YouTube connection."
        });
    }
});




// Disconnect only the signed-in user's YouTube account.
app.post("/api/youtube/disconnect", requireWebSession, async (req, res) => {
    try {
        await disconnectYouTube(res.locals.user.id);
        return res.json({ success: true });
    } catch (error) {
        console.error("Could not disconnect YouTube:", error);
        return res.status(500).json({
            success: false,
            error: "Could not disconnect YouTube."
        });
    }
});





// Start processing a video link
app.post("/api/process-link", requireWebSession, (req, res) => {
    const url = req.body?.url;


    if (typeof url !== "string" || !url.trim()) {
        return res.status(400).json({ success: false, error: "Enter a video link." });
    }


    const job = startWebLinkJob(res.locals.user.id, url.trim());
    return res.status(202).json({ success: true, job });
});


// Create a chunked upload
app.post("/api/uploads/init", requireWebSession, async (req, res) => {
    try {
        const filename = req.body?.filename;
        const size = req.body?.size;


        if (typeof filename !== "string" || typeof size !== "number") {
            return res.status(400).json({ success: false, error: "Invalid upload details." });
        }


        const upload = await createWebUpload(res.locals.user.id, filename, size);
        return res.status(201).json({ success: true, ...upload });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error instanceof Error ? error.message : String(error),
        });
    }
});


// Receive one 16 MB upload chunk at a time
app.put(
    "/api/uploads/:id/:part",
    requireWebSession,
    express.raw({ type: "application/octet-stream", limit: "17mb" }),
    async (req, res) => {
        try {
            const part = Number(req.params.part);
            if (!Buffer.isBuffer(req.body)) {
                return res.status(400).json({ success: false, error: "Upload chunk is missing." });
            }


            await saveWebUploadChunk(res.locals.user.id, String(req.params.id ?? ""), part, req.body);
            return res.json({ success: true, received: part });
        } catch (error) {
            return res.status(400).json({
                success: false,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
);


// Finish upload and begin AI processing
app.post("/api/uploads/:id/complete", requireWebSession, async (req, res) => {
    try {
        const filePath = await finishWebUpload(res.locals.user.id, String(req.params.id ?? ""));
        const job = startWebFileJob(res.locals.user.id, filePath, path.basename(filePath));
        return res.status(202).json({ success: true, job });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error instanceof Error ? error.message : String(error),
        });
    }
});


// Read processing status and generated highlights
app.get("/api/jobs/:id", requireWebSession, (req, res) => {
    const job = getWebJob(res.locals.user.id, String(req.params.id ?? ""));


    if (!job) {
        return res.status(404).json({ success: false, error: "Job not found." });
    }


    return res.json({ success: true, job });
});


// Preview an individual generated clip
app.get("/api/jobs/:id/highlights/:index/video", requireWebSession, (req, res) => {
    const index = Number(req.params.index);
    const requestedVariant = req.query.variant;
    const variant = requestedVariant === "original" ? "original" : "short";
    const filePath = getWebHighlightPath(
        res.locals.user.id,
        String(req.params.id ?? ""),
        index,
        variant
    );


    if (!filePath) {
        return res.status(404).json({ success: false, error: "Clip not found." });
    }


    return res.sendFile(path.resolve(filePath));
});


// Approve and privately upload a highlight to YouTube
app.post("/api/jobs/:id/highlights/:index/approve", requireWebSession, async (req, res) => {
    try {
        const requestedVariant = req.body?.variant;
        if (requestedVariant !== "original" && requestedVariant !== "short") {
            return res.status(400).json({
                success: false,
                error: "Choose either the original highlight or the vertical Short."
            });
        }


        const videoUrl = await approveWebHighlight(
            res.locals.user.id,
            String(req.params.id ?? ""),
            Number(req.params.index),
            requestedVariant
        );
        return res.json({ success: true, videoUrl });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error instanceof Error ? error.message : String(error),
        });
    }
});


// Skip a highlight
app.post("/api/jobs/:id/highlights/:index/skip", requireWebSession, (req, res) => {
    try {
        skipWebHighlight(res.locals.user.id, String(req.params.id ?? ""), Number(req.params.index));
        return res.json({ success: true });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error instanceof Error ? error.message : String(error),
        });
    }
});



// Start server
app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});



