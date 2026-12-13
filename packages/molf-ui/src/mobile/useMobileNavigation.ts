import { useCallback, useEffect, useRef, useState } from "react";
import type { MobileScreen } from "./MobilePrimitives";
import type { MobileUiMode, Transition } from "./types";

export function useMobileNavigation(mode: MobileUiMode) {
  const [screen, setScreen] = useState<MobileScreen>("log");
  const [transition, setTransition] = useState<Transition>("none");
  const screenRef = useRef<MobileScreen>("log");
  const screenStackRef = useRef<readonly MobileScreen[]>(["log"]);
  const suppressPopRef = useRef(false);

  const navigate = useCallback((to: MobileScreen, navMode: Transition) => {
    if (to === screenRef.current && navMode !== "slide-back") {
      setTransition(navMode);
      return;
    }
    if (to !== screenRef.current) {
      screenStackRef.current = [...screenStackRef.current, to];
    }
    screenRef.current = to;
    setScreen(to);
    setTransition(navMode);
    try {
      window.history.pushState({ mvScreen: to }, "");
    } catch {
      // history unavailable in some test envs
    }
  }, []);

  const goBack = useCallback(() => {
    const stack = screenStackRef.current;
    const target: MobileScreen =
      stack.length > 1 ? (stack[stack.length - 2] ?? "log") : "log";
    screenStackRef.current = stack.length > 1 ? stack.slice(0, -1) : ["log"];
    screenRef.current = target;
    setScreen(target);
    setTransition("slide-back");
    try {
      window.history.replaceState({ mvScreen: target }, "");
      if (window.history.length > 1) {
        suppressPopRef.current = true;
        window.history.back();
      }
    } catch {
      // history unavailable: internal stack already moved
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (suppressPopRef.current) {
        suppressPopRef.current = false;
        return;
      }
      const s = (window.history.state as { mvScreen?: MobileScreen } | null)
        ?.mvScreen;
      const prevScreen = screenRef.current;
      const target: MobileScreen = s ?? "log";
      if (target !== prevScreen) {
        const stack = screenStackRef.current;
        if (stack[stack.length - 1] === prevScreen && stack.length > 1) {
          screenStackRef.current = stack.slice(0, -1);
        }
        screenRef.current = target;
        setScreen(target);
        setTransition("slide-back");
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    try {
      window.history.replaceState({ mvScreen: "log" }, "");
    } catch {
      // ignore
    }
  }, []);

  const navTo = useCallback(
    (s: MobileScreen) => {
      if (s === "vote" && mode === "recruiting") return;
      navigate(s, "fade");
    },
    [mode, navigate],
  );

  const openMenu = useCallback(() => navigate("menu", "slide-in"), [navigate]);

  const screenClass =
    transition === "slide-in"
      ? "mv-screen--slide-in"
      : transition === "slide-back"
        ? "mv-screen--slide-back"
        : transition === "fade"
          ? "mv-screen--fade"
          : "";

  return { screen, screenClass, navigate, goBack, navTo, openMenu };
}
