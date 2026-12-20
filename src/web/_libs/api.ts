export class ApiError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = "ApiError";
        this.status = status;
    }
}

export async function apiRequest<T = unknown>(
    path: string,
    options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
    const method = (options.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    if(method !== "GET" && method !== "HEAD") {
        headers["X-Concos-UI"] = "1";
    }
    if(options.body !== undefined) {
        headers["Content-Type"] = "application/json";
    }

    const response = await fetch(path, {
        method,
        credentials: "same-origin",
        headers,
        signal: options.signal,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const text = await response.text();
    let payload: unknown = null;
    try {
        payload = text ? JSON.parse(text) : null;
    }
    catch {
        payload = { error: text };
    }

    if(response.ok == false) {
        const message = (payload && typeof payload === "object" && "error" in payload && typeof (payload as { error?: unknown }).error === "string")
            ? (payload as { error: string }).error
            : `HTTP ${response.status}`;
        throw new ApiError(message, response.status);
    }

    return payload as T;
}
