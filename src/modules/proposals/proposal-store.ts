import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { SHARED_ROOM } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { runInTransaction } from "../store/database";
import { RoomError } from "../store/room-error";
import type { RoomStore, SendResult } from "../store/room-store";
import { collectPage, PAGE_FILE_TYPES } from "./collect";
import type { CollectedPage } from "./collect";
import { ProposalFileStore } from "./file-store";
import { DECIDED_PROPOSALS_SHOWN, MAX_ANSWER_COMMENT_LENGTH, MAX_QUESTION_LENGTH, MAX_REPLY_LENGTH, PROPOSAL_LIST_LIMIT } from "./limits";

/** By the newest version: with decisions it is a mockup to decide on, without any an explanation to read. */
export type ProposalKind = "mockup" | "explanation";

/**
 * Mockup: pending has something to answer; revising has every answer in and some are opinions only,
 * so a new version is due; decided has a choice for every decision.
 * Explanation: unread until the user marks the newest version as read, and again once an answer comes after that;
 * asked while a question about that version waits for its answer.
 */
export type ProposalState = "pending" | "revising" | "decided" | "unread" | "asked" | "read";

const FINISHED_STATES: readonly ProposalState[] = ["decided", "read"];

export interface DecisionInput {
    title: string;
    reason?: string;
    choices: string[];
    /** One of `choices`, word for word. */
    recommended?: string;
    anchor?: string;
}

export interface DecisionAnswer {
    /** Place in the decision's choices; null for an opinion only. */
    choice: number | null;
    comment: string;
    at: string;
}

export interface ProposalDecision {
    id: number;
    title: string;
    reason: string;
    choices: string[];
    recommended: number | null;
    anchor: string;
    answer: DecisionAnswer | null;
    /** What the user said about the decision of the same title in the version before that had an answer. */
    earlier: { version: number; choice: string | null; comment: string } | null;
}

export interface ProposalVersion {
    id: number;
    number: number;
    page: string;
    source_path: string;
    created_at: string;
    decisions: ProposalDecision[];
}

/** What the user wrote to the poster beside the page: a question, or a wish about it. */
export interface ProposalQuestion {
    /** Its place among the proposal's questions, 1 first: what the agent names to answer it. */
    number: number;
    /** The number of the version it was asked on. */
    version: number;
    body: string;
    asked_at: string;
    answer: { text: string; by: string; at: string } | null;
}

export interface ProposalSummary {
    id: number;
    kind: ProposalKind;
    title: string;
    state: ProposalState;
    /** The newest version's number. */
    version: number;
    pending: number;
    /** Decisions with a choice, and those with an opinion only. */
    decided: number;
    opinions: number;
    /** The words chosen, without repeats. */
    chosen: string[];
    /** Questions about the page, and those without an answer yet. */
    questions: number;
    unanswered: number;
    /**
     * Answers the user has not seen: later than their last reading. A new version of an explanation
     * is to be read anyway and leaves none; on a mockup they stay until the user has had them on screen.
     */
    new_answers: number;
    agent_id: string;
    by: string;
    task: number | null;
    workspace_path: string | null;
    created_at: string;
    updated_at: string;
}

export interface ProposalDetail extends Omit<ProposalSummary, "questions"> {
    /** Newest first. */
    versions: ProposalVersion[];
    /** Oldest first. */
    questions: ProposalQuestion[];
}

export interface AnswerInput {
    decisionId: number;
    choice: number | null;
    comment: string;
}

/** What became of the answer once stored: the agent works on with it now, reads it at its next turn, reads it when its session is back, or its card is gone. */
export type AnswerDelivery = "sent" | "next_turn" | "session_closed" | "no_session";

/** The same for a message to one agent, from what storing it returned. */
export function describeDelivery(sent: SendResult): AnswerDelivery {
    if(sent.inactive_recipients != null) {
        return "session_closed";
    }
    if(sent.cannot_wake != null) {
        return "next_turn";
    }
    return "sent";
}

export interface PostResult {
    proposal: number;
    version: number;
    waiting_for: number;
    files: number;
    missing?: string[];
    not_loaded?: string[];
    carried?: string[];
    answers: string;
}

interface ProposalRow {
    id: number;
    workspace_id: string | null;
    task_id: number | null;
    title: string;
    agent_id: string;
    agent_name: string;
    created_at: string;
    updated_at: string;
    display_path: string | null;
}

interface VersionRow {
    id: number;
    number: number;
    source_path: string;
    page: string;
    created_at: string;
    read_at: string | null;
}

const EXPLANATION_NOTE = "Posted as an explanation, since it has no decisions. The user reads it in the concos console under 자료 and may ask about it; each question reaches you as a message, answered with action reply. Nothing waits on it: go on with your work.";
const ANSWERS_NOTE = "The user answers in the concos console under 자료, one decision at a time or several at once; each answer reaches you as a message. End your turn or go on with work it does not decide. An answer settles the design only, never a deployment, a change to live data or a cost.";
const SCOPE_NOTE = "이 답은 시안을 정하는 데만 쓰입니다. 실서버 배포, 실서버 DB 변경, 비용이 드는 일은 따로 승인받아야 합니다.";
const CHAT_SCOPE_NOTE = "이 말은 시안에 대한 것으로만 받아 주세요. 실서버 배포, 실서버 DB 변경, 비용이 드는 일은 따로 승인받아야 합니다.";

function sameChoices(left: string[], right: string[]): boolean {
    return left.length == right.length && left.every((choice, index) => choice == right[index]);
}

/** Nothing in it waits for the user any more. */
function isPast(proposal: ProposalSummary): boolean {
    return FINISHED_STATES.includes(proposal.state) == true && proposal.new_answers == 0;
}

/**
 * Pages put to the user, mockups to decide on and explanations to read, with their versions, the
 * answers and the questions. Everything here is a record: it stays until someone deletes it. Files are copied in when posted, so a page edited or moved
 * afterwards still shows as it was when it was answered.
 */
export class ProposalStore {
    private readonly files: ProposalFileStore;
    /**
     * Per proposal, the last message of answers and what each decision in it stood at before. While
     * its session has not been given that message, the next answer replaces it with one that holds
     * both. Lost with the server; answers then go out as separate messages.
     */
    private readonly lastAnswers = new Map<number, { messageId: number; versionId: number; before: Map<number, number | null> }>();

    constructor(
        private readonly database: DatabaseSync,
        private readonly rooms: RoomStore,
        dataDirectory: string,
    ) {
        this.files = new ProposalFileStore(dataDirectory);
    }

    /** Puts a page to the user as the first version of a new proposal: to decide on, or without decisions to read. */
    post(agentId: string, input: { title: string; page: string; decisions?: DecisionInput[]; files?: string[]; taskId?: number | null }): PostResult {
        const title = input.title.trim();
        if(title == "") {
            throw new RoomError("a proposal needs a title: what the page is about, in a few words the user knows");
        }
        const decisions = this.checkDecisions(input.decisions ?? []);
        const collected = collectPage(input.page, input.files);
        return runInTransaction(this.database, () => {
            const agent = this.requireAgent(agentId);
            const taskId = input.taskId ?? agent.task_id;
            if(input.taskId != null && this.database.prepare("SELECT 1 AS found FROM task WHERE id = :id").get({ id: input.taskId }) == null) {
                throw new RoomError(`no task #${input.taskId}`);
            }
            const now = new Date().toISOString();
            const created = this.database.prepare(`
                INSERT INTO proposal (workspace_id, task_id, title, agent_id, agent_name, created_at, updated_at)
                VALUES (:workspace_id, :task_id, :title, :agent_id, :agent_name, :now, :now)
            `).run({ workspace_id: agent.workspace_id, task_id: taskId, title: title, agent_id: agentId, agent_name: agent.display_name, now: now });
            const proposalId = Number(created.lastInsertRowid);
            this.addVersion(proposalId, 1, input.page, collected, decisions, now);
            return this.postResult(proposalId, 1, collected, []);
        });
    }

    /**
     * Adds a version, after the user's opinions or a change of the page. Its poster gets the
     * answers from then on, so a session that takes the work over also takes them.
     *
     * Flow:
     *  1) What is not given stays: the page's path, the title, the decisions
     *  2) A decision kept word for word with its choices keeps the choice the user made
     */
    update(agentId: string, input: { id: number; title?: string; page?: string; decisions?: DecisionInput[]; files?: string[]; taskId?: number | null }): PostResult {
        const latest = this.latestVersion(this.requireProposal(input.id).id);
        const page = input.page ?? latest.source_path;
        const given = input.decisions == null ? null : this.checkDecisions(input.decisions);
        const collected = collectPage(page, input.files);
        return runInTransaction(this.database, () => {
            const agent = this.requireAgent(agentId);
            const proposal = this.requireProposal(input.id);
            const previous = this.latestVersion(proposal.id);
            const before = this.decisionsOf(proposal.id, previous);
            // (1) What stays
            const decisions = given ?? before.map((decision) => ({
                title: decision.title,
                reason: decision.reason,
                choices: decision.choices,
                recommended: decision.recommended,
                anchor: decision.anchor,
            }));
            const now = new Date().toISOString();
            const versionId = this.addVersion(proposal.id, previous.number + 1, page, collected, decisions, now);

            // (2) Kept choices
            const carried: string[] = [];
            for(const decision of this.decisionsOf(proposal.id, { ...previous, id: versionId, number: previous.number + 1 })) {
                const kept = before.find((old) => old.title == decision.title && sameChoices(old.choices, decision.choices));
                if(kept?.answer?.choice != null) {
                    this.addAnswer(decision.id, kept.answer.choice, kept.answer.comment, kept.answer.at);
                    carried.push(decision.title);
                }
            }
            this.database.prepare(`
                UPDATE proposal
                SET title = :title, agent_id = :agent_id, agent_name = :agent_name, task_id = COALESCE(:task_id, task_id), updated_at = :now
                WHERE id = :id
            `).run({
                title: input.title?.trim() || proposal.title, agent_id: agentId, agent_name: agent.display_name,
                task_id: input.taskId ?? null, now: now, id: proposal.id,
            });
            return this.postResult(proposal.id, previous.number + 1, collected, carried);
        });
    }

    /** For an agent: the proposals of its project and its own; past ones without a question to answer only with `includeDecided`. */
    list(agentId: string, includeDecided: boolean): { proposals: ProposalSummary[]; has_more?: true } {
        const agent = this.requireAgent(agentId);
        const mine = this.rows()
            .filter((row) => row.workspace_id == agent.workspace_id || row.agent_id == agentId)
            .map((row) => this.summaryOf(row))
            .filter((proposal) => includeDecided == true || isPast(proposal) == false || proposal.unanswered > 0);
        const result: { proposals: ProposalSummary[]; has_more?: true } = { proposals: mine.slice(0, PROPOSAL_LIST_LIMIT) };
        if(mine.length > PROPOSAL_LIST_LIMIT) {
            result.has_more = true;
        }
        return result;
    }

    /** For the console: every proposal still open, and the newest decided or read ones, newest change first. */
    listForBoard(): { proposals: ProposalSummary[]; decided_count: number } {
        const all = this.rows().map((row) => this.summaryOf(row));
        const decided = all.filter(isPast);
        const shown = new Set(decided.slice(0, DECIDED_PROPOSALS_SHOWN));
        return {
            proposals: all.filter((proposal) => isPast(proposal) == false || shown.has(proposal) == true),
            decided_count: decided.length,
        };
    }

    read(id: number): ProposalDetail {
        const row = this.requireProposal(id);
        const versions = this.versionRows(id).map((version) => ({
            id: version.id,
            number: version.number,
            page: version.page,
            source_path: version.source_path,
            created_at: version.created_at,
            decisions: this.decisionsOf(id, version),
        }));
        return { ...this.summaryOf(row), versions: versions, questions: this.questionsOf(id) };
    }

    /**
     * Stores the user's answers to decisions of the newest version, one or several, and sends them
     * to its poster as one message, together with those of the message before if the poster has not
     * been given it yet. The answers stand even when no session can take the message.
     */
    answer(personId: string, id: number, answers: AnswerInput[]): { delivery: AnswerDelivery; to: string } {
        if(answers.length == 0) {
            throw new RoomError("no answer given");
        }
        const written = runInTransaction(this.database, () => {
            const proposal = this.requireProposal(id);
            const version = this.latestVersion(id);
            const decisions = this.decisionsOf(id, version);
            const now = new Date().toISOString();
            const before = new Map<number, number | null>();
            for(const answer of answers) {
                const decision = decisions.find((candidate) => candidate.id == answer.decisionId);
                if(decision == null) {
                    throw new RoomError("this decision is not in the newest version");
                }
                const comment = answer.comment.trim();
                if(answer.choice == null && comment == "") {
                    throw new RoomError("an answer needs a choice or an opinion");
                }
                if(answer.choice != null && decision.choices[answer.choice] == null) {
                    throw new RoomError("no such choice");
                }
                if(comment.length > MAX_ANSWER_COMMENT_LENGTH) {
                    throw new RoomError(`an opinion has at most ${MAX_ANSWER_COMMENT_LENGTH} characters`);
                }
                this.addAnswer(decision.id, answer.choice, comment, now);
                before.set(decision.id, decision.answer?.choice ?? null);
            }
            this.touch(id, now);
            return { proposal: proposal, version: version, before: before };
        });

        const last = this.lastAnswers.get(id);
        let before = written.before;
        if(last?.versionId == written.version.id && this.rooms.withdrawUnseen(personId, last.messageId) == true) {
            // what the session was last told, not what an answer it never saw said
            before = new Map([...before, ...last.before]);
        }
        const sent = this.deliver(personId, written.proposal, this.answersText(written.proposal, written.version, before));
        if(sent.messageId != null) {
            this.lastAnswers.set(id, { messageId: sent.messageId, versionId: written.version.id, before: before });
        }
        return { delivery: sent.delivery, to: written.proposal.agent_name };
    }

    /** The answers now standing on the decisions in `before`, which holds the choice each had earlier. */
    private answersText(proposal: ProposalRow, version: VersionRow, before: Map<number, number | null>): string {
        const decisions = this.plainDecisions(version.id);
        const lines: string[] = [];
        decisions.forEach((decision, position) => {
            if(before.has(decision.id) == false || decision.answer == null) {
                return;
            }
            const { choice, comment } = decision.answer;
            const earlier = before.get(decision.id) ?? null;
            let line = `${position + 1}. ${decision.title}: `;
            if(choice == null) {
                line += "고르지 않고 의견만 남겼습니다. 의견을 반영한 새 버전을 올려 주세요.";
                if(earlier != null) {
                    line += ` (앞서 고른 '${decision.choices[earlier]}' 선택은 해제함)`;
                }
            }
            else {
                line += decision.choices[choice];
                if(earlier != null && earlier != choice) {
                    line += ` (앞서 고른 '${decision.choices[earlier]}'에서 바꿈)`;
                }
            }
            if(comment != "") {
                line += `\n   의견: ${comment}`;
            }
            lines.push(line);
        });
        const left = decisions.filter((decision) => decision.answer == null).length;
        return [
            `시안 #${proposal.id} 「${proposal.title}」 버전 ${version.number}에 대한 사용자의 답입니다.`,
            ...lines,
            left == 0 ? "정할 것에 모두 답했습니다." : `아직 답하지 않은 것이 ${left}개 있습니다. 답이 오면 따로 전달됩니다.`,
            SCOPE_NOTE,
        ].join("\n");
    }

    /** Stores the user's question about the page and sends it to its poster. */
    ask(personId: string, id: number, question: string): { delivery: AnswerDelivery; to: string } {
        const body = question.trim();
        if(body == "") {
            throw new RoomError("a question needs text");
        }
        if(body.length > MAX_QUESTION_LENGTH) {
            throw new RoomError(`a question has at most ${MAX_QUESTION_LENGTH} characters`);
        }
        const written = runInTransaction(this.database, () => {
            const proposal = this.requireProposal(id);
            const version = this.latestVersion(id);
            const now = new Date().toISOString();
            this.database.prepare(`
                INSERT INTO proposal_question (version_id, body, asked_at) VALUES (:version_id, :body, :now)
            `).run({ version_id: version.id, body: body, now: now });
            this.touch(id, now);
            return { proposal: proposal, version: version, number: this.questionsOf(id).length };
        });
        const howToReply = `proposal 도구의 reply로 답해 주세요 (id ${id}, question ${written.number}). 답은 화면에서 질문 바로 아래에 표시됩니다. 메시지로 보낸 답은 표시되지 않습니다.`;
        let lines = [
            `설명 #${id} 「${written.proposal.title}」 버전 ${written.version.number}을 읽던 사용자의 질문입니다.`,
            `질문 ${written.number}: ${body}`,
            howToReply,
            "본문을 고쳐야 하는 질문이면 update로 새 버전도 올려 주세요.",
        ];
        if(this.plainDecisions(written.version.id).length > 0) {
            lines = [
                `시안 #${id} 「${written.proposal.title}」 버전 ${written.version.number}을 보던 사용자가 남긴 질문이나 요청입니다. 정할 것에 대한 답은 아니며, 그 답은 따로 전달됩니다.`,
                `질문 ${written.number}: ${body}`,
                howToReply,
                "시안을 고쳐야 하는 말이면 update로 새 버전도 올려 주세요.",
                CHAT_SCOPE_NOTE,
            ];
        }
        return { delivery: this.deliver(personId, written.proposal, lines.join("\n")).delivery, to: written.proposal.agent_name };
    }

    /** Puts an agent's answer under a question; answered again, the new text replaces the old. */
    reply(agentId: string, id: number, number: number, text: string): { proposal: number; question: number; answered: true } {
        const answer = text.trim();
        if(answer == "") {
            throw new RoomError("reply needs text: the answer the user reads under the question");
        }
        if(answer.length > MAX_REPLY_LENGTH) {
            throw new RoomError(`an answer has at most ${MAX_REPLY_LENGTH} characters; put more into the page with update`);
        }
        return runInTransaction(this.database, () => {
            const agent = this.requireAgent(agentId);
            this.requireProposal(id);
            const question = this.questionRows(id)[number - 1];
            if(question == null) {
                throw new RoomError(`proposal #${id} has no question ${number}`);
            }
            const now = new Date().toISOString();
            this.database.prepare(`
                UPDATE proposal_question SET answer = :answer, answered_at = :now, answered_by = :by WHERE id = :id
            `).run({ answer: answer, now: now, by: agent.display_name, id: question.id });
            this.touch(id, now);
            return { proposal: id, question: number, answered: true };
        });
    }

    /** The user has read this version of an explanation, or the answers beside a mockup. */
    confirmRead(id: number, versionId: number): void {
        runInTransaction(this.database, () => {
            this.requireProposal(id);
            const version = this.latestVersion(id);
            if(version.id != versionId) {
                throw new RoomError("this version is not the newest one");
            }
            const now = new Date().toISOString();
            this.database.prepare("UPDATE proposal_version SET read_at = :now WHERE id = :id").run({ now: now, id: versionId });
            if(this.plainDecisions(versionId).length == 0) {
                this.touch(id, now);
            }
        });
    }

    /** With `agentId`, only by an agent of the poster's name; null is the person at the console. */
    delete(agentId: string | null, id: number): { deleted: number; title: string } {
        return runInTransaction(this.database, () => {
            const proposal = this.requireProposal(id);
            if(agentId != null && agentId != proposal.agent_id && this.requireAgent(agentId).display_name != proposal.agent_name) {
                throw new RoomError(`proposal #${id} was not posted by you: ask the user to delete it in the console`);
            }
            const contents = this.database.prepare(`
                SELECT DISTINCT F.sha256
                FROM proposal_file AS F
                JOIN proposal_version AS V
                    ON V.id = F.version_id
                WHERE V.proposal_id = :id
            `).all({ id: id }) as { sha256: string }[];
            this.database.prepare("DELETE FROM proposal WHERE id = :id").run({ id: id });
            this.lastAnswers.delete(id);
            // inside the transaction: a post that keeps the same content waits for this lock first
            const used = this.database.prepare("SELECT 1 AS found FROM proposal_file WHERE sha256 = :sha256 LIMIT 1");
            for(const content of contents) {
                if(used.get({ sha256: content.sha256 }) == null) {
                    this.files.remove(content.sha256);
                }
            }
            return { deleted: id, title: proposal.title };
        });
    }

    /** One file of a version, `isPage` for the page itself; null for a path the version does not hold. */
    pageFile(versionId: number, filePath: string): { type: string; sha256: string; isPage: boolean; read: () => Buffer | null } | null {
        const row = this.database.prepare(`
            SELECT F.sha256, V.page
            FROM proposal_file AS F
            JOIN proposal_version AS V
                ON V.id = F.version_id
            WHERE F.version_id = :version_id AND F.path = :path
        `).get({ version_id: versionId, path: filePath }) as { sha256: string; page: string } | undefined;
        const type = PAGE_FILE_TYPES[path.posix.extname(filePath).toLowerCase()];
        if(row == null || type == null) {
            return null;
        }
        return { type: type, sha256: row.sha256, isPage: row.page == filePath, read: () => this.files.read(row.sha256) };
    }

    private checkDecisions(decisions: DecisionInput[]): { title: string; reason: string; choices: string[]; recommended: number | null; anchor: string }[] {
        const checked = decisions.map((decision) => {
            const title = decision.title.trim();
            const choices = decision.choices.map((choice) => choice.trim());
            if(title == "" || choices.includes("") == true) {
                throw new RoomError("a decision needs a title and choices in words");
            }
            if(new Set(choices).size != choices.length) {
                throw new RoomError(`"${title}" offers the same choice twice`);
            }
            let recommended: number | null = null;
            if(decision.recommended != null) {
                recommended = choices.indexOf(decision.recommended.trim());
                if(recommended < 0) {
                    throw new RoomError(`recommended of "${title}" must be one of its choices, word for word`);
                }
            }
            return { title: title, reason: decision.reason?.trim() ?? "", choices: choices, recommended: recommended, anchor: decision.anchor?.trim().replace(/^#/, "") ?? "" };
        });
        // versions match decisions by title
        if(new Set(checked.map((decision) => decision.title)).size != checked.length) {
            throw new RoomError("two decisions have the same title");
        }
        return checked;
    }

    private requireAgent(agentId: string): { workspace_id: string | null; display_name: string; task_id: number | null } {
        const row = this.database.prepare("SELECT workspace_id, display_name, task_id FROM agent WHERE id = :id").get({ id: agentId });
        if(row == null) {
            throw new RoomError(`unknown agent ${agentId}`);
        }
        return row as { workspace_id: string | null; display_name: string; task_id: number | null };
    }

    private touch(id: number, now: string): void {
        this.database.prepare("UPDATE proposal SET updated_at = :now WHERE id = :id").run({ now: now, id: id });
    }

    /** Newest change first. */
    private rows(): ProposalRow[] {
        return this.database.prepare(`
            SELECT P.id, P.workspace_id, P.task_id, P.title, P.agent_id, P.agent_name, P.created_at, P.updated_at, W.display_path
            FROM proposal AS P
            LEFT JOIN workspace AS W
                ON W.id = P.workspace_id
            ORDER BY P.updated_at DESC, P.id DESC
        `).all() as unknown as ProposalRow[];
    }

    private requireProposal(id: number): ProposalRow {
        const row = this.database.prepare(`
            SELECT P.id, P.workspace_id, P.task_id, P.title, P.agent_id, P.agent_name, P.created_at, P.updated_at, W.display_path
            FROM proposal AS P
            LEFT JOIN workspace AS W
                ON W.id = P.workspace_id
            WHERE P.id = :id
        `).get({ id: id }) as unknown as ProposalRow | undefined;
        if(row == null) {
            throw new RoomError(`no proposal #${id}; it was deleted or never posted`);
        }
        return row;
    }

    private versionRows(proposalId: number): VersionRow[] {
        return this.database.prepare(`
            SELECT id, number, source_path, page, created_at, read_at FROM proposal_version WHERE proposal_id = :id ORDER BY number DESC
        `).all({ id: proposalId }) as unknown as VersionRow[];
    }

    private latestVersion(proposalId: number): VersionRow {
        return this.versionRows(proposalId)[0];
    }

    private plainDecisions(versionId: number): Omit<ProposalDecision, "earlier">[] {
        const rows = this.database.prepare(`
            SELECT D.id, D.title, D.reason, D.choice_list, D.recommended, D.anchor, A.id AS answer_id, A.choice, A.comment, A.answered_at
            FROM proposal_decision AS D
            LEFT JOIN proposal_answer AS A
                ON A.id = (SELECT MAX(N.id) FROM proposal_answer AS N WHERE N.decision_id = D.id)
            WHERE D.version_id = :version_id
            ORDER BY D.position
        `).all({ version_id: versionId }) as unknown as {
            id: number; title: string; reason: string; choice_list: string; recommended: number | null; anchor: string;
            answer_id: number | null; choice: number | null; comment: string | null; answered_at: string | null;
        }[];
        return rows.map((row) => ({
            id: row.id,
            title: row.title,
            reason: row.reason,
            choices: JSON.parse(row.choice_list) as string[],
            recommended: row.recommended,
            anchor: row.anchor,
            answer: row.answer_id == null ? null : { choice: row.choice, comment: row.comment ?? "", at: row.answered_at ?? "" },
        }));
    }

    private decisionsOf(proposalId: number, version: VersionRow): ProposalDecision[] {
        const decisions = this.plainDecisions(version.id);
        const older = this.versionRows(proposalId)
            .filter((other) => other.number < version.number)
            .map((other) => ({ number: other.number, decisions: this.plainDecisions(other.id) }));
        return decisions.map((decision) => {
            for(const past of older) {
                const same = past.decisions.find((other) => other.title == decision.title);
                if(same?.answer != null) {
                    const choice = same.answer.choice == null ? null : same.choices[same.answer.choice];
                    return { ...decision, earlier: { version: past.number, choice: choice, comment: same.answer.comment } };
                }
            }
            return { ...decision, earlier: null };
        });
    }

    /** Oldest first, over all versions: a question's number is its place here. */
    private questionRows(proposalId: number): { id: number; version: number; body: string; asked_at: string; answer: string | null; answered_at: string | null; answered_by: string | null }[] {
        return this.database.prepare(`
            SELECT Q.id, V.number AS version, Q.body, Q.asked_at, Q.answer, Q.answered_at, Q.answered_by
            FROM proposal_question AS Q
            JOIN proposal_version AS V
                ON V.id = Q.version_id
            WHERE V.proposal_id = :id
            ORDER BY Q.id
        `).all({ id: proposalId }) as never;
    }

    private questionsOf(proposalId: number): ProposalQuestion[] {
        return this.questionRows(proposalId).map((row, index) => ({
            number: index + 1,
            version: row.version,
            body: row.body,
            asked_at: row.asked_at,
            answer: row.answer == null ? null : { text: row.answer, by: row.answered_by ?? "", at: row.answered_at ?? "" },
        }));
    }

    private summaryOf(row: ProposalRow): ProposalSummary {
        const versions = this.versionRows(row.id);
        const version = versions[0];
        const decisions = this.plainDecisions(version.id);
        const pending = decisions.filter((decision) => decision.answer == null).length;
        const opinions = decisions.filter((decision) => decision.answer != null && decision.answer.choice == null).length;
        const chosen = decisions.flatMap((decision) => decision.answer?.choice == null ? [] : [decision.choices[decision.answer.choice]]);
        const questions = this.questionsOf(row.id);
        const readings = versions.map((one) => one.read_at ?? "");
        if(decisions.length == 0) {
            readings.push(version.created_at);
        }
        const seenAt = readings.sort()[readings.length - 1];
        const newAnswers = questions.filter((question) => question.answer != null && question.answer.at > seenAt).length;
        let kind: ProposalKind = "mockup";
        let state: ProposalState = "decided";
        if(decisions.length == 0) {
            kind = "explanation";
            state = "unread";
            if(newAnswers == 0 && version.read_at != null) {
                state = "read";
            }
            else if(newAnswers == 0 && questions.some((question) => question.answer == null && question.version == version.number)) {
                state = "asked";
            }
        }
        else if(pending > 0) {
            state = "pending";
        }
        else if(opinions > 0) {
            state = "revising";
        }
        return {
            id: row.id,
            kind: kind,
            title: row.title,
            state: state,
            version: version.number,
            pending: pending,
            decided: chosen.length,
            opinions: opinions,
            chosen: [...new Set(chosen)],
            questions: questions.length,
            unanswered: questions.filter((question) => question.answer == null).length,
            new_answers: newAnswers,
            agent_id: row.agent_id,
            by: row.agent_name,
            task: row.task_id,
            workspace_path: row.display_path,
            created_at: row.created_at,
            updated_at: row.updated_at,
        };
    }

    private addVersion(
        proposalId: number, number: number, sourcePath: string, collected: CollectedPage,
        decisions: { title: string; reason: string; choices: string[]; recommended: number | null; anchor: string }[], now: string,
    ): number {
        const created = this.database.prepare(`
            INSERT INTO proposal_version (proposal_id, number, source_path, page, created_at)
            VALUES (:proposal_id, :number, :source_path, :page, :now)
        `).run({ proposal_id: proposalId, number: number, source_path: path.resolve(sourcePath), page: collected.page, now: now });
        const versionId = Number(created.lastInsertRowid);
        const insertFile = this.database.prepare(`
            INSERT INTO proposal_file (version_id, path, sha256, bytes) VALUES (:version_id, :path, :sha256, :bytes)
        `);
        for(const file of collected.files) {
            const kept = this.files.keep(fs.readFileSync(file.source));
            insertFile.run({ version_id: versionId, path: file.path, sha256: kept.sha256, bytes: kept.bytes });
        }
        const insertDecision = this.database.prepare(`
            INSERT INTO proposal_decision (version_id, position, title, reason, choice_list, recommended, anchor)
            VALUES (:version_id, :position, :title, :reason, :choice_list, :recommended, :anchor)
        `);
        decisions.forEach((decision, position) => {
            insertDecision.run({
                version_id: versionId, position: position, title: decision.title, reason: decision.reason,
                choice_list: JSON.stringify(decision.choices), recommended: decision.recommended, anchor: decision.anchor,
            });
        });
        return versionId;
    }

    private addAnswer(decisionId: number, choice: number | null, comment: string, at: string): void {
        this.database.prepare(`
            INSERT INTO proposal_answer (decision_id, choice, comment, answered_at) VALUES (:decision_id, :choice, :comment, :at)
        `).run({ decision_id: decisionId, choice: choice, comment: comment, at: at });
    }

    private postResult(proposalId: number, number: number, collected: CollectedPage, carried: string[]): PostResult {
        const decisions = this.plainDecisions(this.latestVersion(proposalId).id);
        const result: PostResult = {
            proposal: proposalId,
            version: number,
            waiting_for: decisions.filter((decision) => decision.answer == null).length,
            files: collected.files.length,
            answers: decisions.length == 0 ? EXPLANATION_NOTE : ANSWERS_NOTE,
        };
        if(collected.missing.length > 0) {
            result.missing = collected.missing;
        }
        if(collected.external.length > 0) {
            result.not_loaded = collected.external;
        }
        if(carried.length > 0) {
            result.carried = carried;
        }
        return result;
    }

    private deliver(personId: string, proposal: ProposalRow, text: string): { delivery: AnswerDelivery; messageId: number | null } {
        let recipient: string | null = proposal.agent_id;
        if(this.database.prepare("SELECT 1 AS found FROM agent WHERE id = :id").get({ id: recipient }) == null) {
            // the poster's card was cleaned up; a session of its name in the project goes on with the work
            const named = this.database.prepare(`
                SELECT id FROM agent
                WHERE room = :room AND is_human = 0 AND display_name = :name AND workspace_id IS :workspace_id
                ORDER BY last_seen_at DESC
                LIMIT 1
            `).get({ room: SHARED_ROOM, name: proposal.agent_name, workspace_id: proposal.workspace_id }) as { id: string } | undefined;
            recipient = named?.id ?? null;
        }
        if(recipient == null) {
            return { delivery: "no_session", messageId: null };
        }
        try {
            const sent = this.rooms.sendMessage(personId, {
                to: recipient, kind: "note", text: text, replyTo: null, requestId: null, proposalId: proposal.id,
            });
            return { delivery: describeDelivery(sent), messageId: sent.message_id };
        }
        catch(ex) {
            $logger.child({ context: "proposal-answer", proposal_id: proposal.id, agent_id: recipient }).error(ex, "stored but not sent");
            return { delivery: "no_session", messageId: null };
        }
    }
}
