import { useEffect, useState } from "react";

export function useDocumentColorMode(): "light" | "dark" {
    const [mode, setMode] = useState<"light" | "dark">(() =>
        document.documentElement.classList.contains("dark") ? "dark" : "light",
    );

    useEffect(() => {
        const update = () => {
            setMode(document.documentElement.classList.contains("dark") ? "dark" : "light");
        };
        const observer = new MutationObserver(update);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
        return () => observer.disconnect();
    }, []);

    return mode;
}

export function usePrefersReducedMotion(): boolean {
    const [reduced, setReduced] = useState<boolean>(() =>
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
    );

    useEffect(() => {
        const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
        if(!media) {
            return;
        }
        const onChange = () => setReduced(media.matches);
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    return reduced;
}
