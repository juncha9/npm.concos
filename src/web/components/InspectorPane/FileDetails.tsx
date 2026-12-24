import type { AgentSummary, FileSelection } from "@/_defs/types";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { AgentStatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./InspectorPane.module.scss";
import { DetailCard, InfoRow } from "./InspectorParts";

export interface FileDetailsProps {
    file: FileSelection;
    agents: AgentSummary[];
    onSelectAgent: (agentId: string) => void;
}

export function FileDetails({ file, agents, onSelectAgent }: FileDetailsProps) {
    // `file` is as it was when picked; the cards say what each editor is doing now
    const editors = file.editors.map((editor) => agents.find((agent) => agent.agent_id === editor.agent_id) ?? editor);

    return (
        <>
            <DetailCard title="수정 중인 에이전트" count={editors.length}>
                {editors.length > 1 && (
                    <InlineNotice tone="danger">
                        둘 이상의 에이전트가 같은 파일을 편집하고 있습니다. 충돌하지 않게 한쪽이 먼저 끝내도록 조율하세요.
                    </InlineNotice>
                )}
                {editors.map((editor) => (
                    <button key={editor.agent_id} type="button" className={`${styles.static_item} ${styles.item_button}`} onClick={() => onSelectAgent(editor.agent_id)}>
                        <span className={styles.editor_head}>
                            <strong>{editor.name}</strong>
                            <AgentStatusTag agent={editor} />
                        </span>
                        <span className={styles.pre_wrap}>{editor.task || "맡은 작업이 없습니다."}</span>
                    </button>
                ))}
            </DetailCard>

            <DetailCard title="파일 정보">
                <dl className={styles.info_list}>
                    <InfoRow label="프로젝트">{file.project}</InfoRow>
                    <InfoRow label="경로"><code>{file.path}</code></InfoRow>
                </dl>
            </DetailCard>
        </>
    );
}
