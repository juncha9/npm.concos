export const MAX_PROPOSAL_TITLE_LENGTH = 100;
/** Decisions one version puts to the user, and the choices each offers. */
export const MAX_PROPOSAL_DECISIONS = 20;
export const MIN_DECISION_CHOICES = 2;
export const MAX_DECISION_CHOICES = 6;
export const MAX_DECISION_TITLE_LENGTH = 200;
export const MAX_DECISION_REASON_LENGTH = 600;
export const MAX_DECISION_CHOICE_LENGTH = 120;
export const MAX_DECISION_ANCHOR_LENGTH = 100;
export const MAX_ANSWER_COMMENT_LENGTH = 2000;
/** A question the user asks about an explanation, and the agent's answer under it. */
export const MAX_QUESTION_LENGTH = 2000;
export const MAX_REPLY_LENGTH = 4000;
/** Files and folders named beside the page, for what its scripts load by a name built at run time. */
export const MAX_PROPOSAL_EXTRA_FILES = 20;
/** One version's files together. The largest mockup folder at the time was 38 MB (2026-12-26). */
export const MAX_VERSION_BYTES = 64 * 1024 * 1024;
export const MAX_VERSION_FILES = 1000;
/** Proposals the console lists that are decided or read, newest change first; ones still open are all listed. */
export const DECIDED_PROPOSALS_SHOWN = 50;
/** Proposals one list call of the tool returns. */
export const PROPOSAL_LIST_LIMIT = 30;
