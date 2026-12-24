import fs from "node:fs";

/**
 * Deletes a test's temporary folder, trying again while Windows still holds a file in it.
 * The wait between tries is asynchronous, so handles this process is closing get to close;
 * `rmSync`'s own `maxRetries` blocks them.
 */
export async function removeDirectory(directory: string, beforeTry?: () => Promise<unknown>): Promise<void> {
    const deadline = Date.now() + 9000;
    while(true) {
        try {
            await beforeTry?.();
            fs.rmSync(directory, { recursive: true, force: true });
            return;
        }
        catch(error) {
            if(Date.now() > deadline) {
                throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
    }
}
