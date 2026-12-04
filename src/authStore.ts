import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
    randomBytes,
    randomUUID,
    scrypt as scryptCallback,
    timingSafeEqual,
    createHash,
} from "node:crypto";
import { promisify } from "node:util";


const scrypt = promisify(scryptCallback);
const STORE_PATH = path.join(process.cwd(), ".local", "auth-store.json");
const SESSION_LIFETIME = 30 * 24 * 60 * 60 * 1000;


interface User {
    id: string;
    email: string;
    passwordHash: string;
    salt: string;
    createdAt: string;
}


interface Session {
    userId: string;
    expiresAt: number;
}


interface AuthStore {
    users: User[];
    sessions: Record<string, Session>;
}


export interface PublicUser {
    id: string;
    email: string;
    createdAt: string;
}


let store: AuthStore | undefined;
let saveQueue: Promise<void> = Promise.resolve();


async function loadStore(): Promise<AuthStore> {
    if (store) return store;


    await fs.mkdir(path.dirname(STORE_PATH), { recursive: true });


    try {
        const content = await fs.readFile(STORE_PATH, "utf8");
        const parsed = JSON.parse(content) as AuthStore;


        store = {
            users: Array.isArray(parsed.users) ? parsed.users : [],
            sessions: parsed.sessions ?? {},
        };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
        }


        store = { users: [], sessions: {} };
    }


    return store;
}


async function saveStore(): Promise<void> {
    const current = await loadStore();


    saveQueue = saveQueue.then(async () => {
        const temporaryPath = `${STORE_PATH}.tmp`;


        await fs.writeFile(
            temporaryPath,
            JSON.stringify(current, null, 2),
            { mode: 0o600 }
        );


        await fs.rename(temporaryPath, STORE_PATH);
        await fs.chmod(STORE_PATH, 0o600);
    });


    return saveQueue;
}


function publicUser(user: User): PublicUser {
    return {
        id: user.id,
        email: user.email,
        createdAt: user.createdAt,
    };
}


function hashSession(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}


async function hashPassword(password: string, salt: string): Promise<Buffer> {
    return await scrypt(password, salt, 64) as Buffer;
}


async function createSession(userId: string): Promise<string> {
    const current = await loadStore();
    const token = randomBytes(32).toString("hex");


    current.sessions[hashSession(token)] = {
        userId,
        expiresAt: Date.now() + SESSION_LIFETIME,
    };


    await saveStore();
    return token;
}


export async function registerUser(
    emailInput: string,
    password: string
): Promise<{ user: PublicUser; token: string }> {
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


    const salt = randomBytes(16).toString("hex");
    const passwordHash = (await hashPassword(password, salt)).toString("hex");


    const user: User = {
        id: randomUUID(),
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


export async function loginUser(
    emailInput: string,
    password: string
): Promise<{ user: PublicUser; token: string }> {
    const email = emailInput.trim().toLowerCase();
    const current = await loadStore();
    const user = current.users.find(item => item.email === email);


    if (!user) {
        throw new Error("Incorrect email or password.");
    }


    const storedHash = Buffer.from(user.passwordHash, "hex");
    const suppliedHash = await hashPassword(password, user.salt);


    if (
        storedHash.length !== suppliedHash.length ||
        !timingSafeEqual(storedHash, suppliedHash)
    ) {
        throw new Error("Incorrect email or password.");
    }


    const token = await createSession(user.id);
    return { user: publicUser(user), token };
}


export async function getUserFromSession(
    token: string
): Promise<PublicUser | undefined> {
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


export async function logoutUser(token: string): Promise<void> {
    const current = await loadStore();
    delete current.sessions[hashSession(token)];
    await saveStore();
}
