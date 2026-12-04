export declare function getYouTubeAuthorizationUrl(userId: string): Promise<string>;
export declare function completeYouTubeAuthorization(code: string, state: string): Promise<string>;
export declare function getYouTubeAuthForUser(userId: string): Promise<import("googleapis-common").OAuth2Client>;
export declare function isYouTubeConnected(userId: string): Promise<boolean>;
export declare function disconnectYouTube(userId: string): Promise<void>;
//# sourceMappingURL=youtubeOAuth.d.ts.map