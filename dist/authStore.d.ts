export interface PublicUser {
    id: string;
    email: string;
    createdAt: string;
}
export declare function registerUser(emailInput: string, password: string): Promise<{
    user: PublicUser;
    token: string;
}>;
export declare function loginUser(emailInput: string, password: string): Promise<{
    user: PublicUser;
    token: string;
}>;
export declare function getUserFromSession(token: string): Promise<PublicUser | undefined>;
export declare function logoutUser(token: string): Promise<void>;
//# sourceMappingURL=authStore.d.ts.map