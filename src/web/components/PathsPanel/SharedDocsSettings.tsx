import type { WorkspacesResponse } from "@/_defs/types";
import { AddDocsForm, DocsRow, type DocsActions } from "./DocsFolders";
import styles from "./PathsSettings.module.scss";

interface SharedDocsSettingsProps extends DocsActions {
    workspacesInfo: WorkspacesResponse;
}

/** The docs folders every project reads, without a title of its own. */
export function SharedDocsSettings({ workspacesInfo, onAddDocs, onRemoveDocs }: SharedDocsSettingsProps) {
    const sharedDocs = workspacesInfo.sharedDocs ?? [];
    return (
        <div className={styles.paths_settings}>
            <section className={styles.section}>
                {sharedDocs.length === 0 && <p className={styles.none}>함께 쓰는 문서 폴더가 없습니다.</p>}
                {sharedDocs.map((lib) => (
                    <DocsRow key={lib.root} lib={lib} onRemove={() => onRemoveDocs("shared", lib.name)} />
                ))}
                <AddDocsForm
                    takenNames={[...sharedDocs, ...workspacesInfo.workspaces.flatMap((ws) => ws.docs ?? [])].map((lib) => lib.name)}
                    connected={sharedDocs}
                    onAdd={onAddDocs}
                />
            </section>
        </div>
    );
}
