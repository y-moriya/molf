import { useEffect, useRef, useState } from "react";
import { buildDiscordLoginUrl } from "../api";
import { type AuthUser, isArchiveAdminUser } from "../types";
import { Avatar } from "./Avatar";

export type AppRoute =
  | { readonly kind: "list" }
  | { readonly kind: "village"; readonly villageId: string }
  | { readonly kind: "tokens" }
  | { readonly kind: "muse" }
  | { readonly kind: "admin" };

interface HeaderProps {
  readonly user: AuthUser | null;
  readonly authChecked: boolean;
  readonly route: AppRoute;
  readonly authError: string | null;
  readonly onNavigate: (route: AppRoute) => void;
  readonly onLogout: () => Promise<void>;
  readonly onDismissAuthError: () => void;
}

const OFUSE_URL = "https://ofuse.me/euro";

const AUTH_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  oauth_state_invalid:
    "認証セッションの検証（state / PKCE）に失敗しました。もう一度ログインしてください。",
  oauth_denied: "Discord での認可がキャンセルされました。",
  oauth_token_exchange_failed:
    "Discord とのトークン交換に失敗しました。時間をおいて再試行してください。",
  oauth_profile_failed: "Discord プロフィールの取得に失敗しました。",
};

export function Header(props: HeaderProps) {
  const {
    user,
    authChecked,
    route,
    authError,
    onNavigate,
    onLogout,
    onDismissAuthError,
  } = props;

  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountToggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (user === null) {
      setAccountOpen(false);
    }
  }, [user]);

  useEffect(() => {
    if (!accountOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        accountRef.current !== null &&
        event.target instanceof Node &&
        !accountRef.current.contains(event.target)
      ) {
        setAccountOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAccountOpen(false);
        accountToggleRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountOpen]);

  const returnToPath =
    route.kind === "village"
      ? `/villages/${encodeURIComponent(route.villageId)}`
      : route.kind === "tokens"
        ? "/tokens"
        : route.kind === "muse"
          ? "/muse"
          : route.kind === "admin"
            ? "/admin"
            : "/";

  return (
    <header className="site-header">
      <div className="header-inner">
        <div className="header-brand">
          <a
            href="/"
            className="brand-link"
            onClick={(e) => {
              e.preventDefault();
              onNavigate({ kind: "list" });
            }}
          >
            molf
          </a>
          <nav aria-label="メインナビゲーション" className="header-nav">
            <a
              href="/"
              className={route.kind === "list" ? "nav-link active" : "nav-link"}
              onClick={(e) => {
                e.preventDefault();
                onNavigate({ kind: "list" });
              }}
            >
              村一覧
            </a>
            <a
              href="/muse"
              className={route.kind === "muse" ? "nav-link active" : "nav-link"}
              onClick={(e) => {
                e.preventDefault();
                onNavigate({ kind: "muse" });
              }}
            >
              Museかんたん導入
            </a>
            <a
              href={OFUSE_URL}
              className="nav-link"
              target="_blank"
              rel="noopener noreferrer"
            >
              OFUSE
            </a>
            {isArchiveAdminUser(user) && (
              <a
                href="/admin"
                className={
                  route.kind === "admin" ? "nav-link active" : "nav-link"
                }
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate({ kind: "admin" });
                }}
              >
                管理画面
              </a>
            )}
          </nav>
        </div>

        <div className="header-auth" ref={accountRef}>
          {!authChecked ? (
            <span className="muted-text">認証確認中...</span>
          ) : user !== null ? (
            <>
              <button
                ref={accountToggleRef}
                type="button"
                className="header-avatar-btn"
                aria-label="アカウントメニュー"
                aria-haspopup="dialog"
                aria-expanded={accountOpen}
                aria-controls="header-account-popover"
                onClick={() => setAccountOpen((prev) => !prev)}
              >
                <Avatar
                  displayName={user.displayName}
                  avatarUrl={user.avatarUrl}
                  seedKey={user.userId}
                  size="sm"
                />
              </button>
              {accountOpen && (
                <div
                  id="header-account-popover"
                  className="account-popover"
                  role="dialog"
                  aria-label="アカウント"
                >
                  <div className="account-popover-info">
                    <span className="account-popover-name">
                      {user.displayName}
                    </span>
                    <span className="account-popover-id">
                      {user.discordUserId
                        ? `Discord #${user.discordUserId}`
                        : user.userId}
                    </span>
                  </div>
                  <a
                    href="/tokens"
                    className={
                      route.kind === "tokens"
                        ? "btn btn-secondary account-popover-action active"
                        : "btn btn-secondary account-popover-action"
                    }
                    onClick={(e) => {
                      e.preventDefault();
                      setAccountOpen(false);
                      onNavigate({ kind: "tokens" });
                    }}
                  >
                    APIトークン管理
                  </a>
                  <button
                    type="button"
                    className="btn btn-secondary account-popover-action"
                    onClick={() => {
                      setAccountOpen(false);
                      void onLogout();
                    }}
                  >
                    ログアウト
                  </button>
                </div>
              )}
            </>
          ) : (
            <a
              href={buildDiscordLoginUrl(returnToPath)}
              className="btn btn-primary"
              onClick={(e) => {
                if (
                  !e.defaultPrevented &&
                  e.button === 0 &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.altKey
                ) {
                  e.preventDefault();
                  window.location.assign(
                    buildDiscordLoginUrl(returnToPath, Date.now()),
                  );
                }
              }}
            >
              Discordでログイン
            </a>
          )}
        </div>
      </div>

      {authError !== null && (
        <div className="auth-alert" role="alert">
          <span>
            {AUTH_ERROR_MESSAGES[authError] ??
              `ログインエラーが発生しました (${authError})。`}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onDismissAuthError}
          >
            閉じる
          </button>
        </div>
      )}
    </header>
  );
}
