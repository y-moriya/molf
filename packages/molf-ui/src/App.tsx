import { parseVillageId } from "@molf/engine";
import { lazy, Suspense, useEffect, useState } from "react";
import { fetchMe, logout } from "./api";
import { type AppRoute, Header } from "./components/Header";
import type { AuthUser } from "./types";

const AdminPage = lazy(() =>
  import("./components/AdminPage").then((m) => ({ default: m.AdminPage })),
);
const MuseSetupPage = lazy(() =>
  import("./components/MuseSetupPage").then((m) => ({
    default: m.MuseSetupPage,
  })),
);
const TokensPage = lazy(() =>
  import("./components/TokensPage").then((m) => ({ default: m.TokensPage })),
);
const VillageListPage = lazy(() =>
  import("./components/VillageListPage").then((m) => ({
    default: m.VillageListPage,
  })),
);
const VillageRoomPage = lazy(() =>
  import("./components/VillageRoomPage").then((m) => ({
    default: m.VillageRoomPage,
  })),
);
const MobileVillage = lazy(() =>
  import("./mobile/MobileVillage").then((m) => ({ default: m.MobileVillage })),
);
const MobileVillageList = lazy(() =>
  import("./mobile/MobileVillageList").then((m) => ({
    default: m.MobileVillageList,
  })),
);

function detectNarrowViewport(): boolean {
  if (typeof window === "undefined") return false;
  if (new URLSearchParams(window.location.search).has("mobile")) return true;
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 640px)").matches
  );
}

function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState<boolean>(() => detectNarrowViewport());
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const forced = new URLSearchParams(window.location.search).has("mobile");
    const mq = window.matchMedia("(max-width: 640px)");
    const onChange = (e: MediaQueryListEvent) => {
      setNarrow(forced || e.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

function parseRouteFromLocation(): AppRoute {
  const pathname = window.location.pathname;
  if (pathname === "/tokens") {
    return { kind: "tokens" };
  }
  if (pathname === "/muse") {
    return { kind: "muse" };
  }
  if (pathname === "/admin") {
    return { kind: "admin" };
  }
  const match = pathname.match(/^\/villages\/([^/]+)$/);
  if (match !== null && match[1] !== undefined) {
    const rawId = decodeURIComponent(match[1]);
    if (parseVillageId(rawId) !== null) {
      return {
        kind: "village",
        villageId: rawId,
      };
    }
  }
  return { kind: "list" };
}

function routeToPath(route: AppRoute): string {
  if (route.kind === "tokens") {
    return "/tokens";
  }
  if (route.kind === "muse") {
    return "/muse";
  }
  if (route.kind === "admin") {
    return "/admin";
  }
  if (route.kind === "village") {
    return `/villages/${encodeURIComponent(route.villageId)}`;
  }
  return "/";
}

export function App() {
  const isNarrow = useNarrowViewport();
  const [route, setRoute] = useState<AppRoute>(() => parseRouteFromLocation());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authError, setAuthError] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("auth_error");
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("auth_error")) {
      params.delete("auth_error");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  useEffect(() => {
    const handlePop = () => {
      setRoute(parseRouteFromLocation());
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchMe()
      .then((me) => {
        if (active) {
          setUser(me);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
        }
      })
      .finally(() => {
        if (active) {
          setAuthChecked(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const navigate = (nextRoute: AppRoute) => {
    const nextPath = routeToPath(nextRoute);
    const currentParams = new URLSearchParams(window.location.search);
    const nextUrl = currentParams.has("mobile")
      ? `${nextPath}?mobile`
      : nextPath;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.pushState(null, "", nextUrl);
    }
    setRoute(nextRoute);
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    if (route.kind === "tokens" || route.kind === "admin") {
      navigate({ kind: "list" });
    }
  };

  const suspenseFallback = <p className="muted-text">読み込み中...</p>;
  const parsedVillageId =
    route.kind === "village" ? parseVillageId(route.villageId) : null;

  if (isNarrow && route.kind === "list") {
    return (
      <Suspense fallback={suspenseFallback}>
        <MobileVillageList
          user={user}
          onOpenTokens={() => navigate({ kind: "tokens" })}
          onOpenMuse={() => navigate({ kind: "muse" })}
          onOpenVillage={(vid) => navigate({ kind: "village", villageId: vid })}
        />
      </Suspense>
    );
  }

  if (isNarrow && parsedVillageId !== null) {
    return (
      <Suspense fallback={suspenseFallback}>
        <MobileVillage
          key={parsedVillageId}
          villageId={parsedVillageId}
          user={user}
          onOpenTokens={() => navigate({ kind: "tokens" })}
          onOpenMuse={() => navigate({ kind: "muse" })}
          onOpenVillage={(vid) => navigate({ kind: "village", villageId: vid })}
        />
      </Suspense>
    );
  }

  return (
    <div
      className={
        parsedVillageId !== null ? "app-shell app-shell--room" : "app-shell"
      }
    >
      <Header
        user={user}
        authChecked={authChecked}
        route={route}
        authError={authError}
        onNavigate={navigate}
        onLogout={handleLogout}
        onDismissAuthError={() => setAuthError(null)}
      />

      <Suspense fallback={suspenseFallback}>
        {route.kind === "list" && (
          <VillageListPage
            user={user}
            onOpenVillage={(vid) =>
              navigate({ kind: "village", villageId: vid })
            }
            onOpenMuseSetup={() => navigate({ kind: "muse" })}
          />
        )}

        {parsedVillageId !== null && (
          <VillageRoomPage
            key={parsedVillageId}
            villageId={parsedVillageId}
            user={user}
            onBackToList={() => navigate({ kind: "list" })}
          />
        )}

        {route.kind === "village" && parsedVillageId === null && (
          <VillageListPage
            user={user}
            onOpenVillage={(vid) =>
              navigate({ kind: "village", villageId: vid })
            }
            onOpenMuseSetup={() => navigate({ kind: "muse" })}
          />
        )}

        {route.kind === "tokens" && <TokensPage user={user} />}

        {route.kind === "muse" && <MuseSetupPage user={user} />}

        {route.kind === "admin" && <AdminPage user={user} />}
      </Suspense>
    </div>
  );
}
