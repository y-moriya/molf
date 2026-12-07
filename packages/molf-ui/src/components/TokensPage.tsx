import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  createApiToken,
  createDeviceAuthCode,
  fetchDeviceAuthCodes,
  fetchTokens,
  revokeApiToken,
  revokeDeviceAuthCode,
} from "../api";
import type {
  ApiTokenMetadata,
  AuthUser,
  CreateApiTokenResponse,
  CreateDeviceAuthCodeResponse,
  DeviceAuthCodeMetadata,
  DeviceAuthCodeStatus,
} from "../types";

interface TokensPageProps {
  readonly user: AuthUser | null;
}

const DEVICE_CODE_STATUS_DISPLAY: Readonly<
  Record<
    DeviceAuthCodeStatus,
    { readonly label: string; readonly className: string }
  >
> = {
  pending: { label: "待機中", className: "status-badge status-recruiting" },
  consumed: { label: "交換済み", className: "status-badge status-playing" },
  expired: { label: "期限切れ", className: "status-badge status-abandoned" },
  revoked: { label: "取消済み", className: "status-badge status-abandoned" },
};

function resolveDefaultMcpUrl(): string {
  const configured: unknown = import.meta.env.VITE_MCP_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim();
  }
  if (
    typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" ||
      window.location.hostname === "localhost")
  ) {
    return "http://127.0.0.1:8788/mcp";
  }
  return "<MOLF_MCP_URL>";
}

export function TokensPage(props: TokensPageProps) {
  const { user } = props;
  const [tokens, setTokens] = useState<readonly ApiTokenMetadata[]>([]);
  const [deviceCodes, setDeviceCodes] = useState<
    readonly DeviceAuthCodeMetadata[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [deviceTokenName, setDeviceTokenName] = useState("");
  const [creatingDeviceCode, setCreatingDeviceCode] = useState(false);
  const [createdDeviceCode, setCreatedDeviceCode] =
    useState<CreateDeviceAuthCodeResponse | null>(null);
  const [revokingCodeId, setRevokingCodeId] = useState<string | null>(null);
  const [deviceCodeCopied, setDeviceCodeCopied] = useState(false);
  const [commandCopied, setCommandCopied] = useState(false);

  const [tokenName, setTokenName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createdResult, setCreatedResult] =
    useState<CreateApiTokenResponse | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiTokenMetadata | null>(
    null,
  );
  const [revoking, setRevoking] = useState(false);
  const [copied, setCopied] = useState(false);

  const deviceCodeDialogRef = useRef<HTMLDialogElement>(null);
  const createdDialogRef = useRef<HTMLDialogElement>(null);
  const revokeDialogRef = useRef<HTMLDialogElement>(null);
  const deviceCodeCloseBtnRef = useRef<HTMLButtonElement>(null);
  const createdCloseBtnRef = useRef<HTMLButtonElement>(null);
  const revokeCancelBtnRef = useRef<HTMLButtonElement>(null);
  const deviceNameInputId = useId();
  const deviceCodeTitleId = useId();
  const nameInputId = useId();
  const createdTitleId = useId();
  const revokeTitleId = useId();

  const refreshTokens = useCallback(async () => {
    const list = await fetchTokens();
    setTokens(list);
  }, []);

  const refreshDeviceCodes = useCallback(async () => {
    const codes = await fetchDeviceAuthCodes();
    setDeviceCodes(codes);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [tokensRes, codesRes] = await Promise.allSettled([
      fetchTokens(),
      fetchDeviceAuthCodes(),
    ]);
    const errors: string[] = [];
    if (tokensRes.status === "fulfilled") {
      setTokens(tokensRes.value);
    } else {
      errors.push(
        tokensRes.reason instanceof Error
          ? tokensRes.reason.message
          : "トークン一覧の取得に失敗しました",
      );
    }
    if (codesRes.status === "fulfilled") {
      setDeviceCodes(codesRes.value);
    } else {
      errors.push(
        codesRes.reason instanceof Error
          ? codesRes.reason.message
          : "連携コード一覧の取得に失敗しました",
      );
    }
    if (errors.length > 0) {
      setError(errors.join(" / "));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (user !== null) {
      void loadAll();
    } else {
      setLoading(false);
    }
  }, [user, loadAll]);

  useEffect(() => {
    const dialog = deviceCodeDialogRef.current;
    if (dialog === null) return;
    if (createdDeviceCode !== null) {
      if (!dialog.open) {
        dialog.showModal();
        deviceCodeCloseBtnRef.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [createdDeviceCode]);

  useEffect(() => {
    const dialog = createdDialogRef.current;
    if (dialog === null) return;
    if (createdResult !== null) {
      if (!dialog.open) {
        dialog.showModal();
        createdCloseBtnRef.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [createdResult]);

  useEffect(() => {
    const dialog = revokeDialogRef.current;
    if (dialog === null) return;
    if (revokeTarget !== null) {
      if (!dialog.open) {
        dialog.showModal();
        revokeCancelBtnRef.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [revokeTarget]);

  if (user === null) {
    return (
      <main className="page-container">
        <h1>APIトークン管理</h1>
        <p className="muted-text">
          API
          トークンの発行・失効を行うには右上の「Discordでログイン」からログインしてください。
        </p>
      </main>
    );
  }

  const handleCreateDeviceCode = async (
    e: React.FormEvent<HTMLFormElement>,
  ) => {
    e.preventDefault();
    const trimmed = deviceTokenName.trim();
    if (trimmed.length === 0) {
      setError("連携名（エージェント名）を入力してください。");
      return;
    }
    setCreatingDeviceCode(true);
    setError(null);
    setDeviceCodeCopied(false);
    setCommandCopied(false);
    try {
      const res = await createDeviceAuthCode(trimmed);
      setCreatedDeviceCode(res);
      setDeviceTokenName("");
      await refreshDeviceCodes();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "連携コードの発行に失敗しました",
      );
    } finally {
      setCreatingDeviceCode(false);
    }
  };

  const handleRevokeDeviceCode = async (codeId: string) => {
    setRevokingCodeId(codeId);
    setError(null);
    try {
      await revokeDeviceAuthCode(codeId);
      await refreshDeviceCodes();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "連携コードの取り消しに失敗しました",
      );
    } finally {
      setRevokingCodeId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = tokenName.trim();
    if (trimmed.length === 0) {
      setError("トークン名を入力してください。");
      return;
    }
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const res = await createApiToken(trimmed);
      setCreatedResult(res);
      setTokenName("");
      await refreshTokens();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "トークン発行に失敗しました",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeConfirm = async () => {
    if (revokeTarget === null) return;
    setRevoking(true);
    setError(null);
    try {
      await revokeApiToken(revokeTarget.id);
      setRevokeTarget(null);
      await refreshTokens();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "トークンの失効に失敗しました",
      );
    } finally {
      setRevoking(false);
    }
  };

  const mcpUrl = resolveDefaultMcpUrl();
  const initCommand =
    createdDeviceCode !== null
      ? `pnpm --filter @molf/runner init --mcp-url ${mcpUrl} --code ${createdDeviceCode.code}`
      : "";

  return (
    <main className="page-container">
      <h1>APIトークン管理</h1>
      <p className="muted-text">
        AI エージェント（Claude Code / Muse / `@molf/runner` 等）が MCP
        サーバーへ接続するための連携コードまたは静的 API
        トークンを発行・管理できます。
      </p>

      {error !== null && (
        <p className="error-banner" role="alert" aria-live="polite">
          {error}
        </p>
      )}

      <section className="panel-card" aria-label="エージェント連携コード発行">
        <h2>エージェント連携コードを発行（推奨）</h2>
        <p className="muted-text">
          10分間・1回限り有効な承認コードを発行します。
          <code>@molf/runner init --code ...</code> または{" "}
          <code>/auth/exchange</code>{" "}
          でトークンへ交換できるため、チャット等に平文の API
          トークンを送信せずに連携できます。
        </p>
        <form onSubmit={handleCreateDeviceCode} className="inline-form">
          <div className="field">
            <label htmlFor={deviceNameInputId}>
              連携名（エージェント名） <span aria-hidden="true">*</span>
            </label>
            <input
              id={deviceNameInputId}
              name="deviceTokenName"
              type="text"
              required
              maxLength={64}
              value={deviceTokenName}
              onChange={(e) => setDeviceTokenName(e.target.value)}
              placeholder="例: Claude Code / ローカルランナー"
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={creatingDeviceCode}
          >
            {creatingDeviceCode ? "発行中..." : "連携コードを発行"}
          </button>
        </form>
      </section>

      <section className="panel-card" aria-label="発行済み連携コード一覧">
        <h2>発行済み連携コード</h2>
        {loading ? (
          <p className="muted-text">読み込み中...</p>
        ) : deviceCodes.length === 0 ? (
          <p className="muted-text">発行済みの連携コードはまだありません。</p>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>名前</th>
                  <th>コード</th>
                  <th>状態</th>
                  <th>有効期限</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {deviceCodes.map((code) => {
                  const statusDisplay = DEVICE_CODE_STATUS_DISPLAY[code.status];
                  const isPending = code.status === "pending";
                  const isRevokingThis = revokingCodeId === code.id;
                  return (
                    <tr key={code.id}>
                      <td>{code.tokenName}</td>
                      <td>
                        <code>{code.codeHint}</code>
                      </td>
                      <td>
                        <span className={statusDisplay.className}>
                          {statusDisplay.label}
                        </span>
                      </td>
                      <td>{code.expiresAt}</td>
                      <td>
                        {isPending && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={isRevokingThis}
                            onClick={() => {
                              void handleRevokeDeviceCode(code.id);
                            }}
                          >
                            {isRevokingThis ? "取消中..." : "取り消す"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel-card" aria-label="新規トークン発行">
        <h2>新しいAPIトークンを発行</h2>
        <p className="muted-text">
          直接 Bearer トークンを発行します。トークンの平文は発行時の 1
          回のみ表示されます。
        </p>
        <form onSubmit={handleCreate} className="inline-form">
          <div className="field">
            <label htmlFor={nameInputId}>
              トークン名 <span aria-hidden="true">*</span>
            </label>
            <input
              id={nameInputId}
              name="tokenName"
              type="text"
              required
              maxLength={64}
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="例: Claude Code / Muse"
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={creating}>
            {creating ? "発行中..." : "トークンを発行"}
          </button>
        </form>
      </section>

      <section className="panel-card" aria-label="発行済みトークン一覧">
        <h2>発行済みトークン</h2>
        {loading ? (
          <p className="muted-text">読み込み中...</p>
        ) : tokens.length === 0 ? (
          <p className="muted-text">発行済みのトークンはまだありません。</p>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>名前</th>
                  <th>プレフィックス</th>
                  <th>状態</th>
                  <th>最終利用</th>
                  <th>作成日時</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {tokens.map((tok) => {
                  const isRevoked = tok.revokedAt !== null;
                  return (
                    <tr key={tok.id}>
                      <td>{tok.name}</td>
                      <td>
                        <code>{tok.tokenPrefix}...</code>
                      </td>
                      <td>
                        <span
                          className={
                            isRevoked
                              ? "status-badge status-abandoned"
                              : "status-badge status-playing"
                          }
                        >
                          {isRevoked ? "失効済み" : "有効"}
                        </span>
                      </td>
                      <td>{tok.lastUsedAt ?? "未使用"}</td>
                      <td>{tok.createdAt}</td>
                      <td>
                        {!isRevoked && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setRevokeTarget(tok)}
                          >
                            失効する
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <dialog
        ref={deviceCodeDialogRef}
        aria-labelledby={deviceCodeTitleId}
        className="modal-dialog"
        onClose={() => {
          if (deviceCodeDialogRef.current !== null) {
            deviceCodeDialogRef.current.returnValue = "";
          }
          setCreatedDeviceCode(null);
        }}
      >
        <div className="dialog-body">
          <h1 id={deviceCodeTitleId} className="dialog-title">
            エージェント連携コードを発行しました（10分間・1回限り）
          </h1>
          <p className="muted-text">
            有効期限は 10 分間で、1
            回のみトークンへ交換できます。交換後は自動的に無効化されます。
          </p>
          {createdDeviceCode !== null && (
            <>
              <div className="token-reveal-box">
                <code className="token-value">{createdDeviceCode.code}</code>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(createdDeviceCode.code)
                      .then(() => {
                        setDeviceCodeCopied(true);
                      });
                  }}
                >
                  {deviceCodeCopied ? "コピー済み" : "コードをコピー"}
                </button>
              </div>
              <p className="muted-text">
                以下のコマンドを実行すると、連携コードを使って安全に初期設定できます。
              </p>
              <div className="token-reveal-box">
                <code className="token-value">{initCommand}</code>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(initCommand)
                      .then(() => {
                        setCommandCopied(true);
                      });
                  }}
                >
                  {commandCopied ? "コマンドをコピー済み" : "コマンドをコピー"}
                </button>
              </div>
            </>
          )}
          <div className="dialog-actions">
            <button
              ref={deviceCodeCloseBtnRef}
              type="button"
              className="btn btn-primary"
              onClick={() => setCreatedDeviceCode(null)}
            >
              控え終わったので閉じる
            </button>
          </div>
        </div>
      </dialog>

      <dialog
        ref={createdDialogRef}
        aria-labelledby={createdTitleId}
        className="modal-dialog"
        onClose={() => {
          if (createdDialogRef.current !== null) {
            createdDialogRef.current.returnValue = "";
          }
          setCreatedResult(null);
        }}
      >
        <div className="dialog-body">
          <h1 id={createdTitleId} className="dialog-title">
            APIトークンを発行しました（今回のみ表示）
          </h1>
          <p className="muted-text">
            安全のためサーバーにはハッシュのみ保存しています。この画面を閉じると二度と再表示できません。
          </p>
          {createdResult !== null && (
            <div className="token-reveal-box">
              <code className="token-value">{createdResult.token}</code>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(createdResult.token)
                    .then(() => {
                      setCopied(true);
                    });
                }}
              >
                {copied ? "コピー済み" : "コピー"}
              </button>
            </div>
          )}
          <div className="dialog-actions">
            <button
              ref={createdCloseBtnRef}
              type="button"
              className="btn btn-primary"
              onClick={() => setCreatedResult(null)}
            >
              控え終わったので閉じる
            </button>
          </div>
        </div>
      </dialog>

      <dialog
        ref={revokeDialogRef}
        aria-labelledby={revokeTitleId}
        className="modal-dialog"
        onClose={() => {
          if (revokeDialogRef.current !== null) {
            revokeDialogRef.current.returnValue = "";
          }
          setRevokeTarget(null);
        }}
      >
        <div className="dialog-body">
          <h1 id={revokeTitleId} className="dialog-title">
            APIトークンを失効させますか？
          </h1>
          <p>
            「{revokeTarget?.name}」（
            <code>{revokeTarget?.tokenPrefix}...</code>
            ）を失効させると、このトークンを使用している AI
            エージェントは即座に接続できなくなります。
          </p>
          <div className="dialog-actions">
            <button
              ref={revokeCancelBtnRef}
              type="button"
              className="btn btn-secondary"
              disabled={revoking}
              onClick={() => setRevokeTarget(null)}
            >
              キャンセル
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={revoking}
              onClick={() => {
                void handleRevokeConfirm();
              }}
            >
              {revoking ? "失効中..." : "失効を確定"}
            </button>
          </div>
        </div>
      </dialog>
    </main>
  );
}
