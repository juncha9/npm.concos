import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "@iconify/react";
import { Button, Chip, Modal } from "@heroui/react";
import type { OverviewData, SettingsPart, WorkspaceView } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { HelpPopover } from "@/components/StatusTag/StatusTag";
import { SettingsNavButton } from "./SettingsNavButton";
import { SettingsProjectList } from "./SettingsProjectList";
import styles from "./SettingsDialog.module.scss";

interface SettingsDialogProps {
    isOpen: boolean;
    part: SettingsPart;
    workspaces: WorkspaceView[];
    /** For the order of the projects; null until it has loaded. */
    overview: OverviewData | null;
    hasClientUpdate: boolean;
    moduleFlags: { docs: boolean; secrets: boolean } | null;
    errorMessage: string | null;
    onDismissError: () => void;
    onSelectPart: (part: SettingsPart) => void;
    onRefresh: () => Promise<void>;
    onClose: () => void;
    /** The page of the part. */
    children: ReactNode;
}

/** The frame of the settings: its pages on the left, and the picked one with its name on the right. */
export function SettingsDialog({
    isOpen,
    part,
    workspaces,
    overview,
    hasClientUpdate,
    moduleFlags,
    errorMessage,
    onDismissError,
    onSelectPart,
    onRefresh,
    onClose,
    children,
}: SettingsDialogProps) {
    const refreshingRef = useRef(false);
    // narrow screens show one of the two; wide ones show both
    const [view, setView] = useState<"menu" | "part">("menu");
    const navRef = useRef<HTMLElement>(null);
    const backRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if(isOpen === false) {
            setView("menu");
        }
    }, [isOpen]);

    const selectPart = (next: SettingsPart) => {
        onSelectPart(next);
        setView("part");
        // the pressed button hides on a narrow screen, and Esc needs the focus inside the window
        requestAnimationFrame(() => backRef.current?.focus());
    };

    let title: string;
    let description: string;
    if(part === "clients") {
        title = "클라이언트 연결";
        description = "AI 앱이 concos를 쓰도록 등록합니다.";
    }
    else if(part === "modules") {
        title = "내장 모듈";
        description = "에이전트에게 주는 기능을 켜고 끕니다.";
    }
    else if(part === "server") {
        title = "웹 화면 · 서버";
        description = "포트와 서버의 상태를 봅니다.";
    }
    else if(part === "shared-docs") {
        title = "모든 프로젝트 공용";
        description = "모든 프로젝트의 에이전트가 함께 읽는 문서 폴더입니다.";
    }
    else {
        const workspacePath = part.slice("project:".length);
        title = workspaces.find((workspace) => workspace.workspacePath === workspacePath)?.projectName ?? "";
        description = workspacePath;
    }
    const isProject = part.startsWith("project:");

    return (
        <Modal.Backdrop isOpen={isOpen} onOpenChange={(open) => { if(open === false) onClose(); }} isDismissable>
            <Modal.Container className={styles.container}>
                <Modal.Dialog className={styles.settings_dialog} data-view={view}>
                    <nav ref={navRef} className={styles.nav} aria-label="설정">
                        <div className={styles.nav_head}>
                            <Modal.Heading className={styles.nav_title}>설정</Modal.Heading>
                            <Button variant="ghost" size="sm" isIconOnly className={styles.narrow_only} aria-label="설정 닫기" onPress={onClose}>
                                <Icon icon={ICONS.x} width={16} height={16} />
                            </Button>
                        </div>
                        <h3 className={styles.nav_group}>일반</h3>
                        <SettingsNavButton
                            label="클라이언트 연결"
                            icon={ICONS.plug}
                            isCurrent={part === "clients"}
                            dotLabel={hasClientUpdate ? "업데이트 가능" : undefined}
                            onPress={() => selectPart("clients")}
                        />
                        <SettingsNavButton label="내장 모듈" icon={ICONS.box} isCurrent={part === "modules"} onPress={() => selectPart("modules")} />
                        <SettingsNavButton label="웹 화면 · 서버" icon={ICONS.server} isCurrent={part === "server"} onPress={() => selectPart("server")} />
                        <div className={styles.projects}>
                            <SettingsProjectList workspaces={workspaces} overview={overview} part={part} onSelectPart={selectPart} />
                        </div>
                    </nav>

                    <section className={styles.part} aria-labelledby="settings-part-title">
                        <header className={styles.head}>
                            <Button
                                ref={backRef}
                                variant="ghost"
                                size="sm"
                                isIconOnly
                                className={styles.narrow_only}
                                aria-label="설정 메뉴로"
                                onPress={() => {
                                    setView("menu");
                                    requestAnimationFrame(() => navRef.current?.querySelector<HTMLElement>("[aria-current]")?.focus());
                                }}
                            >
                                <Icon icon={ICONS.chevronLeft} width={18} height={18} />
                            </Button>
                            <div className={styles.head_text}>
                                <div className={styles.title_row}>
                                    <h2 id="settings-part-title">{title}</h2>
                                    {part === "modules" && <HelpPopover topic="modules" />}
                                    {(isProject || part === "shared-docs") && moduleFlags?.docs === false && (
                                        <Chip variant="soft" size="sm" color="warning">문서 모듈 꺼짐</Chip>
                                    )}
                                    {isProject && moduleFlags?.secrets === false && (
                                        <Chip variant="soft" size="sm" color="warning">비밀 관리 모듈 꺼짐</Chip>
                                    )}
                                </div>
                                <p className={isProject ? "mono" : undefined} title={description}>{description}</p>
                            </div>
                            <Button
                                variant="ghost"
                                size="sm"
                                isIconOnly
                                aria-label="새로고침"
                                // not disabled meanwhile: it would lose the focus, and the window its Esc
                                onPress={async () => {
                                    if(refreshingRef.current == true) {
                                        return;
                                    }
                                    refreshingRef.current = true;
                                    try {
                                        await onRefresh();
                                    }
                                    finally {
                                        refreshingRef.current = false;
                                    }
                                }}
                            >
                                <Icon icon={ICONS.refresh} width={16} height={16} />
                            </Button>
                            <Button variant="ghost" size="sm" isIconOnly aria-label="설정 닫기" onPress={onClose}>
                                <Icon icon={ICONS.x} width={16} height={16} />
                            </Button>
                        </header>
                        {errorMessage != null && (
                            <div className={styles.error} role="alert">
                                <InlineNotice tone="danger">{errorMessage}</InlineNotice>
                                <Button variant="ghost" size="sm" isIconOnly aria-label="오류 닫기" onPress={onDismissError}>
                                    <Icon icon={ICONS.x} width={14} height={14} />
                                </Button>
                            </div>
                        )}
                        {/* keyed: another part starts at its top, with none of the last one's input */}
                        <div key={part} className={styles.body} data-settings-part={part}>{children}</div>
                    </section>
                </Modal.Dialog>
            </Modal.Container>
        </Modal.Backdrop>
    );
}
