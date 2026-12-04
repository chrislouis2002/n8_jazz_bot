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
exports.registerUser = registerUser;
exports.loginUser = loginUser;
exports.getUserFromSession = getUserFromSession;
exports.logoutUser = logoutUser;
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_crypto_1 = require("node:crypto");
const node_util_1 = require("node:util");
const scrypt = (0, node_util_1.promisify)(node_crypto_1.scrypt);
const STORE_PATH = path.join(process.cwd(), ".local", "auth-store.json");
const SESSION_LIFETIME = 30 * 24 * 60 * 60 * 1000;
let store;
let saveQueue = Promise.resolve();
async function loadStore() {
    if (store)
        return store;
    await fs.mkdir(path.dirname(STORE_PATH), { recursive: true });
    try {
        const content = await fs.readFile(STORE_PATH, "utf8");
        const parsed = JSON.parse(content);
        store = {
            users: Array.isArray(parsed.users) ? parsed.users : [],
            sessions: parsed.sessions ?? {},
        };
    }
    catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
        store = { users: [], sessions: {} };
    }
    return store;
}
async function saveStore() {
    const current = await loadStore();
    saveQueue = saveQueue.then(async () => {
        const temporaryPath = `${STORE_PATH}.tmp`;
        await fs.writeFile(temporaryPath, JSON.stringify(current, null, 2), { mode: 0o600 });
        await fs.rename(temporaryPath, STORE_PATH);
        await fs.chmod(STORE_PATH, 0o600);
    });
    return saveQueue;
}
function publicUser(user) {
    return {
        id: user.id,
        email: user.email,
        createdAt: user.createdAt,
    };
}
function hashSession(token) {
    return (0, node_crypto_1.createHash)("sha256").update(token).digest("hex");
}
async function hashPassword(password, salt) {
    return await scrypt(password, salt, 64);
}
async function createSession(userId) {
    const current = await loadStore();
    const token = (0, node_crypto_1.randomBytes)(32).toString("hex");
    current.sessions[hashSession(token)] = {
        userId,
        expiresAt: Date.now() + SESSION_LIFETIME,
    };
    await saveStore();
    return token;
}
async function registerUser(emailInput, password) {
    const email = emailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        throw new Error("Enter a valid email address.");
    }
    if (password.length < 12 || password.length > 128) {
        throw new Error("Password must be between 12 and 128 characters.");
    }
    const current = await loadStore();
    if (current.users.some(user => user.email === email)) {
        throw new Error("An account with this email already exists.");
    }
    const salt = (0, node_crypto_1.randomBytes)(16).toString("hex");
    const passwordHash = (await hashPassword(password, salt)).toString("hex");
    const user = {
        id: (0, node_crypto_1.randomUUID)(),
        email,
        passwordHash,
        salt,
        createdAt: new Date().toISOString(),
    };
    current.users.push(user);
    await saveStore();
    const token = await createSession(user.id);
    return { user: publicUser(user), token };
}
async function loginUser(emailInput, password) {
    const email = emailInput.trim().toLowerCase();
    const current = await loadStore();
    const user = current.users.find(item => item.email === email);
    if (!user) {
        throw new Error("Incorrect email or password.");
    }
    const storedHash = Buffer.from(user.passwordHash, "hex");
    const suppliedHash = await hashPassword(password, user.salt);
    if (storedHash.length !== suppliedHash.length ||
        !(0, node_crypto_1.timingSafeEqual)(storedHash, suppliedHash)) {
        throw new Error("Incorrect email or password.");
    }
    const token = await createSession(user.id);
    return { user: publicUser(user), token };
}
async function getUserFromSession(token) {
    const current = await loadStore();
    const key = hashSession(token);
    const session = current.sessions[key];
    if (!session || session.expiresAt <= Date.now()) {
        if (session) {
            delete current.sessions[key];
            await saveStore();
        }
        return undefined;
    }
    const user = current.users.find(item => item.id === session.userId);
    return user ? publicUser(user) : undefined;
}
async function logoutUser(token) {
    const current = await loadStore();
    delete current.sessions[hashSession(token)];
    await saveStore();
}
//# sourceMappingURL=authStore.js.map