import { useEffect, useState } from "react";

export const MOBILE_SETTINGS_KEY = "molf-mobile-settings-v1";

function readStoredAutoDark(): boolean {
  try {
    if (typeof window === "undefined") {
      return true;
    }
    const raw = window.localStorage.getItem(MOBILE_SETTINGS_KEY);
    if (raw === null) {
      return true;
    }
    const parsed: unknown = JSON.parse(raw);
    return !(
      typeof parsed === "object" &&
      parsed !== null &&
      "autoDark" in parsed &&
      parsed.autoDark === false
    );
  } catch {
    return true;
  }
}

export function useSystemDarkMode(autoDarkOverride?: boolean): boolean {
  const [storedAutoDark] = useState<boolean>(() => readStoredAutoDark());
  const [systemDark, setSystemDark] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const autoDark = autoDarkOverride ?? storedAutoDark;
  return autoDark ? systemDark : false;
}
