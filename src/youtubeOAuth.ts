import { google } from "googleapis";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";


const credentialsPath = path.join(
    process.cwd(),
    "credentials",
    "clipforge-web-oauth-client.json"
);


const tokenDirectory = path.join(
    process.cwd(),
    ".local",
    "youtube-tokens"
);


const redirectUri = "http://localhost:3000/api/youtube/callback";
const uploadScope = "https://www.googleapis.com/auth/youtube.upload";
const STATE_LIFETIME_MS = 10 * 60 * 1000;


interface PendingOAuthState {
    userId: string;
    expiresAt: number;
}


const pendingStates = new Map<string, PendingOAuthState>();


function validateUserId(userId: string): void {
    if (!/^[a-f0-9-]{36}$/i.test(userId)) {
        throw new Error("Invalid user ID");
    }
}


async function createOAuthClient() {
    const raw = await fs.readFile(credentialsPath, "utf8");
    const config = JSON.parse(raw).web;


    if (!config?.client_id || !config?.client_secret) {
        throw new Error("ClipForge Web OAuth credentials are invalid");
    }


    return new google.auth.OAuth2(
        config.client_id,
        config.client_secret,
        redirectUri
    );
}


function tokenPathForUser(userId: string): string {
    validateUserId(userId);
    return path.join(tokenDirectory, `${userId}.json`);
}


async function saveUserTokens(
    userId: string,
    tokens: Record<string, unknown>
): Promise<void> {
    const destination = tokenPathForUser(userId);


    await fs.mkdir(tokenDirectory, {
        recursive: true,
        mode: 0o700
    });
    await fs.chmod(tokenDirectory, 0o700);


    const temporary = `${destination}.${randomUUID()}.tmp`;


    await fs.writeFile(
        temporary,
        JSON.stringify(tokens, null, 2),
        { mode: 0o600 }
    );


    await fs.rename(temporary, destination);
    await fs.chmod(destination, 0o600);
}


export async function getYouTubeAuthorizationUrl(
    userId: string
): Promise<string> {
    validateUserId(userId);


    const now = Date.now();


    for (const [state, entry] of pendingStates) {
        if (entry.expiresAt <= now) {
            pendingStates.delete(state);
        }
    }


    const state = randomBytes(32).toString("hex");


    pendingStates.set(state, {
        userId,
        expiresAt: now + STATE_LIFETIME_MS
    });


    const auth = await createOAuthClient();


    return auth.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: [uploadScope],
        state
    });
}


export async function completeYouTubeAuthorization(
    code: string,
    state: string
): Promise<string> {
    const pending = pendingStates.get(state);


    pendingStates.delete(state);


    if (!pending || pending.expiresAt <= Date.now()) {
        throw new Error("YouTube connection request expired. Please try again.");
    }


    const auth = await createOAuthClient();
    const { tokens } = await auth.getToken(code);


    if (!tokens.refresh_token) {
        throw new Error(
            "Google did not provide a refresh token. Disconnect ClipForge from your Google account permissions and try connecting again."
        );
    }


    await saveUserTokens(
        pending.userId,
        tokens as Record<string, unknown>
    );


    return pending.userId;
}


export async function getYouTubeAuthForUser(userId: string) {
    const tokenPath = tokenPathForUser(userId);


    let tokens: Record<string, unknown>;


    try {
        tokens = JSON.parse(await fs.readFile(tokenPath, "utf8"));
    } catch {
        throw new Error("Connect your YouTube account before uploading.");
    }


    const auth = await createOAuthClient();
    auth.setCredentials(tokens);


    auth.on("tokens", (updatedTokens) => {
        const merged = {
            ...tokens,
            ...updatedTokens
        };


        tokens = merged;


        void saveUserTokens(
            userId,
            merged as Record<string, unknown>
        ).catch((error) => {
            console.error("Could not save refreshed YouTube credentials:", error);
        });
    });


    return auth;
}


export async function isYouTubeConnected(userId: string): Promise<boolean> {
    try {
        await fs.access(tokenPathForUser(userId));
        return true;
    } catch {
        return false;
    }
}


export async function disconnectYouTube(userId: string): Promise<void> {
    try {
        await fs.unlink(tokenPathForUser(userId));
    } catch (error) {
        if (
            error &&
            typeof error === "object" &&
            "code" in error &&
            error.code !== "ENOENT"
        ) {
            throw error;
        }
    }
}
