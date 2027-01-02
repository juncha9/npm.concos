import { useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Dropdown, Label } from "@heroui/react";
import type { OverviewData, SettingsPart, WorkspaceView } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { HelpPopover } from "@/components/StatusTag/StatusTag";
import { collectUsage, findProjects, keepOrder, orderProjects, parentFolder, pathKey, reasonOf, sharedNames } from "./project-order";
import type { ProjectOrder, ProjectSort } from "./project-order";
import { SettingsNavButton } from "./SettingsNavButton";
import styles from "./SettingsProjectList.module.scss";

const SORT_KEY = "concos-settings-project-sort";
const SORT_LABELS: Record<ProjectSort, string> = { recent: "최근 쓴 순", name: "이름순" };

/** The search field shows when there are more projects than this. */
const SEARCH_ABOVE = 8;

interface SettingsProjectListProps {
    workspaces: WorkspaceView[];
    /** Null until it has loaded. */
    overview: Pick<OverviewData, "agents" | "tasks"> | null;
    part: SettingsPart;
    onSelectPart: (part: SettingsPart) => void;
}

function loadSort(): ProjectSort {
    try {
        return window.localStorage.getItem(SORT_KEY) === "name" ? "name" : "recent";
    }
    catch {
        return "recent";
    }
}

/** The project part of the settings menu. Its order stays as it was when the window opened; only the reasons follow the room. */
export function SettingsProjectList({ workspaces, overview, part, onSelectPart }: SettingsProjectListProps) {
    const [sort, setSort] = useState(loadSort);
    const [search, setSearch] = useState("");
    const [heldOrder, setHeldOrder] = useState<ProjectOrder | null>(null);

    const usages = collectUsage(overview?.agents ?? [], overview?.tasks ?? [], Date.now());
    const order = heldOrder ?? orderProjects(workspaces, usages, sort);
    // held from the first time both are there: an order made of half the data would stay wrong
    if(heldOrder == null && overview != null && workspaces.length > 0) {
        setHeldOrder(order);
    }

    const { recent, rest } = keepOrder(order, workspaces);
    const sameNames = sharedNames(workspaces);
    const hasSearch = workspaces.length > SEARCH_ABOVE;
    const isSearching = hasSearch === true && search.trim() !== "";
    const found = isSearching ? findProjects([...recent, ...rest], search) : [];

    const renderProject = (workspace: WorkspaceView) => (
        <SettingsNavButton
            key={workspace.workspacePath}
            label={workspace.projectName}
            icon={ICONS.folder}
            folder={sameNames.has(workspace.projectName) ? parentFolder(workspace.workspacePath) : undefined}
            note={reasonOf(usages.get(pathKey(workspace.workspacePath))) ?? undefined}
            isCurrent={part === `project:${workspace.workspacePath}`}
            onPress={() => onSelectPart(`project:${workspace.workspacePath}`)}
        />
    );

    return (
        <div className={styles.settings_project_list}>
            <div className={styles.head}>
                <h3>프로젝트 설정</h3>
                {workspaces.length > 1 && (
                    <Dropdown>
                        <Button variant="ghost" size="sm" className={styles.sort_button} aria-label={`프로젝트 정렬: ${SORT_LABELS[sort]}`}>
                            {SORT_LABELS[sort]}
                            <Icon icon={ICONS.chevronRight} width={12} height={12} />
                        </Button>
                        <Dropdown.Popover placement="bottom end" className={styles.sort_popover}>
                            <Dropdown.Menu
                                aria-label="프로젝트 정렬"
                                selectionMode="single"
                                disallowEmptySelection
                                selectedKeys={[sort]}
                                onAction={(key) => {
                                    const next = key as ProjectSort;
                                    setSort(next);
                                    setHeldOrder(null);
                                    try {
                                        window.localStorage.setItem(SORT_KEY, next);
                                    }
                                    catch {
                                        // the choice then lasts until the window closes
                                    }
                                }}
                            >
                                <Dropdown.Item id="recent" textValue={SORT_LABELS.recent}>
                                    <Dropdown.ItemIndicator />
                                    <Label>{SORT_LABELS.recent}</Label>
                                </Dropdown.Item>
                                <Dropdown.Item id="name" textValue={SORT_LABELS.name}>
                                    <Dropdown.ItemIndicator />
                                    <Label>{SORT_LABELS.name}</Label>
                                </Dropdown.Item>
                            </Dropdown.Menu>
                        </Dropdown.Popover>
                    </Dropdown>
                )}
            </div>

            {hasSearch && (
                <label className={styles.search}>
                    <Icon icon={ICONS.search} width={14} height={14} />
                    <input
                        type="text"
                        aria-label="프로젝트 찾기"
                        placeholder="프로젝트 찾기"
                        autoComplete="off"
                        spellCheck={false}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        onKeyDown={(event) => {
                            // the Enter or Esc that ends a Korean syllable is the input method's
                            if(event.nativeEvent.isComposing === true) {
                                event.stopPropagation();
                                return;
                            }
                            if(event.key === "Escape" && search !== "") {
                                event.stopPropagation();
                                setSearch("");
                            }
                            else if(event.key === "Enter" && found.length > 0) {
                                onSelectPart(`project:${found[0].workspacePath}`);
                            }
                        }}
                    />
                </label>
            )}

            <div className={styles.list}>
                {isSearching === false && (
                    <>
                        <SettingsNavButton
                            label="모든 프로젝트 공용"
                            icon={ICONS.shared}
                            isCurrent={part === "shared-docs"}
                            onPress={() => onSelectPart("shared-docs")}
                        />
                        {recent.length > 0 && (
                            <div className={styles.group}>
                                <h4>최근 쓴 프로젝트</h4>
                                <HelpPopover topic="recentProjects" />
                            </div>
                        )}
                        {recent.map(renderProject)}
                        {recent.length > 0 && rest.length > 0 && (
                            <div className={styles.group}>
                                <h4>그 밖의 프로젝트</h4>
                            </div>
                        )}
                        {rest.map(renderProject)}
                    </>
                )}
                {found.map(renderProject)}
                {isSearching === true && found.length === 0 && <p className={styles.none} role="status">찾는 프로젝트가 없습니다.</p>}
            </div>
        </div>
    );
}
