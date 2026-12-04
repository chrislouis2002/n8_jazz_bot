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
exports.getYouTubeAuthorizationUrl = getYouTubeAuthorizationUrl;
exports.completeYouTubeAuthorization = completeYouTubeAuthorization;
exports.getYouTubeAuthForUser = getYouTubeAuthForUser;
exports.isYouTubeConnected = isYouTubeConnected;
exports.disconnectYouTube = disconnectYouTube;
const googleapis_1 = require("googleapis");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_crypto_1 = require("node:crypto");
const credentialsPath = path.join(process.cwd(), "credentials", "clipforge-web-oauth-client.json");
const tokenDirectory = path.join(process.cwd(), ".local", "youtube-tokens");
const redirectUri = "http://localhost:3000/api/youtube/callback";
const uploadScope = "https://www.googleapis.com/auth/youtube.upload";
const STATE_LIFETIME_MS = 10 * 60 * 1000;
const pendingStates = new Map();
function validateUserId(userId) {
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
    return new googleapis_1.google.auth.OAuth2(config.client_id, config.client_secret, redirectUri);
}
function tokenPathForUser(userId) {
    validateUserId(userId);
    return path.join(tokenDirectory, `${userId}.json`);
}
async function saveUserTokens(userId, tokens) {
    const destination = tokenPathForUser(userId);
    await fs.mkdir(tokenDirectory, {
        recursive: true,
        mode: 0o700
    });
    await fs.chmod(tokenDirectory, 0o700);
    const temporary = `${destination}.${(0, node_crypto_1.randomUUID)()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(tokens, null, 2), { mode: 0o600 });
    await fs.rename(temporary, destination);
    await fs.chmod(destination, 0o600);
}
async function getYouTubeAuthorizationUrl(userId) {
    validateUserId(userId);
    const now = Date.now();
    for (const [state, entry] of pendingStates) {
        if (entry.expiresAt <= now) {
            pendingStates.delete(state);
        }
    }
    const state = (0, node_crypto_1.randomBytes)(32).toString("hex");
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
async function completeYouTubeAuthorization(code, state) {
    const pending = pendingStates.get(state);
    pendingStates.delete(state);
    if (!pending || pending.expiresAt <= Date.now()) {
        throw new Error("YouTube connection request expired. Please try again.");
    }
    const auth = await createOAuthClient();
    const { tokens } = await auth.getToken(code);
    if (!tokens.refresh_token) {
        throw new Error("Google did not provide a refresh token. Disconnect ClipForge from your Google account permissions and try connecting again.");
    }
    await saveUserTokens(pending.userId, tokens);
    return pending.userId;
}
async function getYouTubeAuthForUser(userId) {
    const tokenPath = tokenPathForUser(userId);
    let tokens;
    try {
        tokens = JSON.parse(await fs.readFile(tokenPath, "utf8"));
    }
    catch {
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
        void saveUserTokens(userId, merged).catch((error) => {
            console.error("Could not save refreshed YouTube credentials:", error);
        });
    });
    return auth;
}
async function isYouTubeConnected(userId) {
    try {
        await fs.access(tokenPathForUser(userId));
        return true;
    }
    catch {
        return false;
    }
}
async function disconnectYouTube(userId) {
    try {
        await fs.unlink(tokenPathForUser(userId));
    }
    catch (error) {
        if (error &&
            typeof error === "object" &&
            "code" in error &&
            error.code !== "ENOENT") {
            throw error;
        }
    }
}
//# sourceMappingURL=youtubeOAuth.js.map