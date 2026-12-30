import { RoomError } from "../store/room-error";
import type { ValueSchema } from "../mcp/tool-schema";
import {
    MAX_DECISION_ANCHOR_LENGTH,
    MAX_DECISION_CHOICE_LENGTH,
    MAX_DECISION_CHOICES,
    MAX_DECISION_REASON_LENGTH,
    MAX_DECISION_TITLE_LENGTH,
    MAX_PROPOSAL_DECISIONS,
    MAX_PROPOSAL_EXTRA_FILES,
    MAX_PROPOSAL_TITLE_LENGTH,
    MAX_REPLY_LENGTH,
    MIN_DECISION_CHOICES,
} from "./limits";
import type { DecisionInput, ProposalStore } from "./proposal-store";

const PATH_LENGTH = 1000;
const NUMBER: ValueSchema = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };

export const PROPOSAL_DESCRIPTION = "HTML pages the user sees in the concos console under 자료. post with decisions: a mockup the user decides on, picking beside it; each answer reaches you as a message, and so does what they ask about it. post without decisions: an explanation the user reads and may ask about, for what figures, tables or a comparison show better than chat, or when the user asks for one; a short answer belongs in chat. update: a new version of id, after opinions, a question or a change; it becomes yours, and a decision kept word for word keeps the user's choice. reply: your answer to a question about either kind, shown under it. list: your project's with something open. read: one whole, with every version, answer, opinion and question. delete: one you posted by mistake, with all of it.";

export const PROPOSAL_PROPERTIES: Record<string, ValueSchema> = {
    action: { type: "string", enum: ["post", "update", "reply", "list", "read", "delete"] },
    id: { ...NUMBER, description: "The proposal, for every action but post and list." },
    title: { type: "string", maxLength: MAX_PROPOSAL_TITLE_LENGTH, description: "What the page is about, in a few words the user knows, in their language. Required to post." },
    page: { type: "string", maxLength: PATH_LENGTH, description: "Absolute path of the HTML file. It is copied with the images, styles and scripts it names, from its folder or one beside it; nothing on other hosts loads. A document needs no styles: without any, with or without decisions, plain headings, paragraphs, tables, figures and inline SVG get the console's document look. Required to post; with update, the same path when left out." },
    decisions: {
        type: "array",
        minItems: 1,
        maxItems: MAX_PROPOSAL_DECISIONS,
        description: "What the user is to decide, in the user's language. Leave out to post an explanation; with update, the same ones when left out, else the whole new list.",
        items: {
            type: "object",
            required: ["title", "choices"],
            additionalProperties: false,
            properties: {
                title: { type: "string", minLength: 1, maxLength: MAX_DECISION_TITLE_LENGTH, description: "The one thing to decide. Keep the title in a later version: the user's earlier opinion shows under it." },
                reason: { type: "string", maxLength: MAX_DECISION_REASON_LENGTH, description: "What the user needs to know to choose, in a sentence or two." },
                choices: { type: "array", minItems: MIN_DECISION_CHOICES, maxItems: MAX_DECISION_CHOICES, items: { type: "string", minLength: 1, maxLength: MAX_DECISION_CHOICE_LENGTH }, description: "Each in a few plain words. An opinion can always be written beside them." },
                recommended: { type: "string", maxLength: MAX_DECISION_CHOICE_LENGTH, description: "The choice you recommend, word for word." },
                anchor: { type: "string", maxLength: MAX_DECISION_ANCHOR_LENGTH, description: "id of the element in the page this is about; a button scrolls there." },
            },
        },
    },
    files: { type: "array", maxItems: MAX_PROPOSAL_EXTRA_FILES, items: { type: "string", maxLength: PATH_LENGTH }, description: "Files or folders to bring besides, relative to the page. Most are found by themselves, also images whose names scripts put together from a folder and a value. The answer lists what is missing, * standing for the value: name the folder here and update, or the user sees broken images." },
    task: { ...NUMBER, description: "The task it belongs to; the one your card is on when left out." },
    question: { ...NUMBER, description: "With reply: the question's number, as its message names it." },
    text: { type: "string", maxLength: MAX_REPLY_LENGTH, description: "With reply: the answer, plain text in the user's language. A later reply replaces it." },
    include_decided: { type: "boolean", description: "With list: decided and read ones too." },
};

/** Runs one call of the `proposal` tool; `consoleOpen` tells whether the user can reach the console now. */
export function runProposalTool(store: ProposalStore, agentId: string, values: Record<string, unknown>, consoleOpen: () => boolean): unknown {
    const args = values as {
        action: "post" | "update" | "reply" | "list" | "read" | "delete"; id?: number; title?: string; page?: string;
        decisions?: DecisionInput[]; files?: string[]; task?: number; question?: number; text?: string; include_decided?: boolean;
    };
    if(args.action == "list") {
        return store.list(agentId, args.include_decided == true);
    }
    if(args.action != "post" && args.id == null) {
        throw new RoomError(`${args.action} needs id: the proposal's number (action list shows them)`);
    }
    if(args.action == "read") {
        const proposal = store.read(args.id!);
        return {
            ...proposal,
            versions: proposal.versions.map((version) => ({
                number: version.number,
                page: version.source_path,
                created_at: version.created_at,
                decisions: version.decisions.map((decision) => ({
                    title: decision.title,
                    choices: decision.choices,
                    recommended: decision.recommended == null ? undefined : decision.choices[decision.recommended],
                    // the words, not the place: an agent reading "1" has guessed wrong before it counts
                    answer: decision.answer == null ? null : {
                        choice: decision.answer.choice == null ? null : decision.choices[decision.answer.choice],
                        comment: decision.answer.comment == "" ? undefined : decision.answer.comment,
                        at: decision.answer.at,
                    },
                })),
            })),
        };
    }
    if(args.action == "reply") {
        if(args.question == null || args.text == null) {
            throw new RoomError("reply needs id, question and text");
        }
        return store.reply(agentId, args.id!, args.question, args.text);
    }
    if(args.action == "delete") {
        return store.delete(agentId, args.id!);
    }
    let result;
    if(args.action == "post") {
        if(args.title == null || args.page == null) {
            throw new RoomError("post needs title and page, and decisions when the user is to decide something");
        }
        result = store.post(agentId, { title: args.title, page: args.page, decisions: args.decisions, files: args.files, taskId: args.task ?? null });
    }
    else {
        result = store.update(agentId, { id: args.id!, title: args.title, page: args.page, decisions: args.decisions, files: args.files, taskId: args.task ?? null });
    }
    if(consoleOpen() == false) {
        return { ...result, console_off: "The web console is off, so the user cannot see this yet: tell them to run concos web." };
    }
    return result;
}
