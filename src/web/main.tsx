import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "@heroui/react";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "@/_styles/index.css";
import "@/_styles/index.scss";
import "@/_libs/icons";
import { App } from "./App";

const rootEl = document.getElementById("root");
if(rootEl) {
    createRoot(rootEl).render(
        <StrictMode>
            <I18nProvider locale="ko-KR">
                <App />
            </I18nProvider>
        </StrictMode>,
    );
}
