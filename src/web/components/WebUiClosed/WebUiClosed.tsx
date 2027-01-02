import { Icon } from "@iconify/react";
import { ICONS } from "@/_libs/icons";
import styles from "./WebUiClosed.module.scss";

/** Takes the page's place once the web page is turned off from the settings. */
export function WebUiClosed() {
    return (
        <div className={styles.web_ui_closed}>
            <div className={styles.icon}><Icon icon={ICONS.server} width={22} height={22} /></div>
            <h3>웹 화면을 껐습니다</h3>
            <p>다시 열려면 터미널에서 <code className={styles.inline_code}>concos web</code>을 실행하세요.</p>
        </div>
    );
}
