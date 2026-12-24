import { IpcClient, IpcDisconnectedError, IpcRemoteError } from "./ipc-client";
import { resolveIpcEndpoint } from "./ipc-protocol";
import { ensureServerRunning } from "./lifecycle";

const CONNECT_TIMEOUT_MS = 3000;
/** Leaves the closing server time to start its successor before every waiter tries to. */
const RESUME_DELAY_MS = 300;
const RESUME_ATTEMPTS = 5;
/** A wait that held this long was not part of the same outage as the one before it. */
const STEADY_WAIT_MS = 10_000;

/**
 * Sends a wake wait and, when the server goes away under it, sends it again to the next one.
 * `waitedMs` tells the server how much of the watch is already spent, and that this caller
 * comes back. A server stopped on purpose answers the wait instead, which ends it.
 */
export async function waitAcrossRestarts<T>(
    type: "wake.wait" | "wake.wait_agent",
    payload: object,
    options: { dataDirectory: string; signal?: AbortSignal },
): Promise<T> {
    const startedMs = Date.now();
    let losses = 0;
    for(;;) {
        const client = new IpcClient(resolveIpcEndpoint(options.dataDirectory));
        const cancel = (): void => client.close();
        options.signal?.addEventListener("abort", cancel, { once: true });
        let connectedMs: number | null = null;
        try {
            await ensureServerRunning({ dataDirectory: options.dataDirectory });
            if(options.signal?.aborted == true) {
                throw new IpcDisconnectedError("wait cancelled");
            }
            await client.connect(CONNECT_TIMEOUT_MS);
            connectedMs = Date.now();
            return await client.call<T>(type, { ...payload, waitedMs: connectedMs - startedMs });
        }
        catch(ex) {
            const neverConnected = connectedMs == null && losses == 0;
            if(ex instanceof IpcRemoteError || options.signal?.aborted == true || neverConnected == true) {
                throw ex;
            }
            if(connectedMs != null && Date.now() - connectedMs >= STEADY_WAIT_MS) {
                losses = 0;
            }
            losses += 1;
            if(losses > RESUME_ATTEMPTS) {
                throw ex;
            }
        }
        finally {
            options.signal?.removeEventListener("abort", cancel);
            client.close();
        }
        await new Promise((resolve) => setTimeout(resolve, RESUME_DELAY_MS * losses));
    }
}
