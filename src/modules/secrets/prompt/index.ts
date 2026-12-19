import { LocalUserInputPrompt } from "./listener";

export interface PendingInput {
    file: string;   // path relative to the project root, shown on the page
    key: string;    // shown on the page
    multiline?: boolean;   // true: a multi-line field; line breaks reach onSubmit as LF
}

export interface RequestResult {
    opened: boolean;   // whether the default browser was opened
    url?: string;      // set only when it could not be opened
}

export interface UserInputPrompt {
    // Registers a pending item, starts the listener if none is running, and opens the input page.
    // When the user submits a value, calls onSubmit(value) and removes the item once it succeeds.
    // When onSubmit rejects, keeps the item and shows the failure on the page.
    // Registering the same file and key again replaces the earlier item.
    request(item: PendingInput, onSubmit: (value: string) => Promise<void>): Promise<RequestResult>;
    // Closes the listener and drops pending items. Called when the server shuts down.
    close(): Promise<void>;
}

export interface UserInputPromptOptions {
    // Opens the input page URL in the default browser; true when opened. Tests replace it with a stand-in.
    openBrowser?: (url: string) => Promise<boolean>;
}

export function createUserInputPrompt(options: UserInputPromptOptions = {}): UserInputPrompt {
    return new LocalUserInputPrompt(options);
}
