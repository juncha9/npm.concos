import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IssuedTicket } from "./types";

export const SESSION_COOKIE_NAME = "concos_sid";
export const DEFAULT_TICKET_TTL_MS = 30_000;
export const DEFAULT_MAX_TICKETS = 20;

interface TicketRecord {
    ticket: string;
    expiresAtMs: number;
}

function safeEqualString(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left, "utf8");
    const rightBuffer = Buffer.from(right, "utf8");
    if(leftBuffer.length !== rightBuffer.length) {
        return false;
    }
    return timingSafeEqual(leftBuffer, rightBuffer);
}

function hashSessionId(sessionId: string): string {
    return createHash("sha256").update(sessionId, "utf8").digest("hex");
}

export class WebAuthStore {
    private readonly tickets = new Map<string, TicketRecord>();
    /** SHA-256 of each session id, so handing them to the next server gives no id away. */
    private readonly sessions: Set<string>;
    private readonly ticketTtlMs: number;
    private readonly maxTickets: number;
    private readonly now: () => number;

    constructor(options: { ticketTtlMs?: number; maxTickets?: number; now?: () => number; sessionHashes?: string[] } = {}) {
        this.ticketTtlMs = options.ticketTtlMs ?? DEFAULT_TICKET_TTL_MS;
        this.maxTickets = options.maxTickets ?? DEFAULT_MAX_TICKETS;
        this.now = options.now ?? (() => Date.now());
        this.sessions = new Set(options.sessionHashes ?? []);
    }

    issueTicket(baseUrl: string): IssuedTicket {
        const currentMs = this.now();
        this.pruneExpiredTickets(currentMs);
        while(this.tickets.size >= this.maxTickets) {
            const oldestKey = this.tickets.keys().next().value;
            if(oldestKey == null) {
                break;
            }
            this.tickets.delete(oldestKey);
        }
        const ticket = randomBytes(32).toString("hex");
        const expiresAtMs = currentMs + this.ticketTtlMs;
        this.tickets.set(ticket, { ticket, expiresAtMs });
        return {
            ticket,
            url: `${baseUrl}/auth?ticket=${ticket}`,
            expiresAt: new Date(expiresAtMs).toISOString(),
        };
    }

    consumeTicket(candidate: string | null): string | null {
        if(candidate == null || candidate.length === 0) {
            return null;
        }
        const currentMs = this.now();
        let matchedKey: string | null = null;
        let matchedRecord: TicketRecord | null = null;
        for(const [key, record] of this.tickets.entries()) {
            if(safeEqualString(key, candidate) == true) {
                matchedKey = key;
                matchedRecord = record;
            }
        }
        if(matchedKey != null) {
            this.tickets.delete(matchedKey);
        }
        this.pruneExpiredTickets(currentMs);
        if(matchedRecord == null || matchedRecord.expiresAtMs <= currentMs) {
            return null;
        }
        const sessionId = randomBytes(32).toString("hex");
        this.sessions.add(hashSessionId(sessionId));
        return sessionId;
    }

    hasValidSession(sessionId: string | null): boolean {
        if(sessionId == null || sessionId.length === 0) {
            return false;
        }
        const candidate = hashSessionId(sessionId);
        let matched = false;
        for(const active of this.sessions) {
            if(safeEqualString(active, candidate) == true) {
                matched = true;
            }
        }
        return matched;
    }

    sessionHashes(): string[] {
        return [...this.sessions];
    }

    clear(): void {
        this.tickets.clear();
        this.sessions.clear();
    }

    private pruneExpiredTickets(currentMs: number): void {
        for(const [key, record] of this.tickets.entries()) {
            if(record.expiresAtMs <= currentMs) {
                this.tickets.delete(key);
            }
        }
    }
}

export function parseSessionCookie(cookieHeader: string | undefined): string | null {
    if(cookieHeader == null || cookieHeader.trim() === "") {
        return null;
    }
    const parts = cookieHeader.split(";");
    for(const part of parts) {
        const separatorIndex = part.indexOf("=");
        if(separatorIndex < 0) {
            continue;
        }
        const name = part.slice(0, separatorIndex).trim();
        if(name !== SESSION_COOKIE_NAME) {
            continue;
        }
        const value = part.slice(separatorIndex + 1).trim();
        if(value.length === 0) {
            return null;
        }
        return value;
    }
    return null;
}

export function buildSessionCookieHeader(sessionId: string): string {
    return `${SESSION_COOKIE_NAME}=${sessionId}; HttpOnly; SameSite=Strict; Path=/`;
}
