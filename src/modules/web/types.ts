import type {
    BoardChangeEvent,
    BoardChangeKind,
    ClientApplyResult,
    ClientPreviewResult,
    ClientRegistrationStatus,
    ClientSetupAction,
    ConcosSettings,
    PreviewFileDiff,
    RuntimeInfoResponse,
    ServerInfo,
    WebBoardBackend,
    WebUiSettingsUpdateResult,
} from "../server/contracts";

export type {
    BoardChangeEvent,
    BoardChangeKind,
    ClientApplyResult,
    ClientPreviewResult,
    ClientRegistrationStatus,
    ClientSetupAction,
    ConcosSettings,
    PreviewFileDiff,
    RuntimeInfoResponse,
    ServerInfo,
    WebBoardBackend,
    WebUiSettingsUpdateResult,
};

export interface IssuedTicket {
    ticket: string;
    url: string;
    expiresAt: string;
}

export interface WebUiServerOptions {
    backend: WebBoardBackend;
    port?: number;
    staticDirectory?: string;
    ticketTtlMs?: number;
    maxTickets?: number;
    now?: () => number;
    /** Browsers signed in to the server before a restart (`WebUiServer.sessionHashes`). */
    sessionHashes?: string[];
}

export interface WebUiServer {
    readonly host: string;
    readonly port: number;
    readonly url: string;
    readonly connectedClientCount: () => number;
    issueTicket(): IssuedTicket;
    sessionHashes(): string[];
    close(): Promise<void>;
}
