import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  buildDiscordLoginUrl,
  createDeviceAuthCode,
  fetchVillages,
} from "../api";
import {
  buildMuseSideChatPrompt,
  DEFAULT_AGENT_DISPLAY_NAME,
  MUSE_PERSONA_CATEGORIES,
  MUSE_PERSONA_PRESETS,
  type MusePersonaCategoryId,
  type MusePersonaPresetId,
  resolveDefaultMuseMcpUrl,
} from "../muse-prompt";
import type { AuthUser, VillageIndexItem } from "../types";

interface MuseSetupPageProps {
  readonly user: AuthUser | null;
}

const COPY_FEEDBACK_MS = 2500;

export function MuseSetupPage(props: MuseSetupPageProps) {
  const { user } = props;

  const [presetId, setPresetId] = useState<MusePersonaPresetId>("chat");
  const [openCategoryId, setOpenCategoryId] =
    useState<MusePersonaCategoryId | null>("basic");
  const [agentDisplayName, setAgentDisplayName] = useState("");

  const [deviceCode, setDeviceCode] = useState("");
  const [deviceCodeExpiresAt, setDeviceCodeExpiresAt] = useState<string | null>(
    null,
  );
  const [issuingCode, setIssuingCode] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);

  const [villages, setVillages] = useState<readonly VillageIndexItem[]>([]);
  const [loadingVillages, setLoadingVillages] = useState(true);
  const [selectedVillageId, setSelectedVillageId] = useState("");
  const [mcpUrl, setMcpUrl] = useState(() => resolveDefaultMuseMcpUrl());

  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const [statusMessage, setStatusMessage] = useState("");

  const promptCodeId = useId();
  const displayNameInputId = useId();
  const deviceCodeInputId = useId();
  const villageSelectId = useId();
  const mcpUrlInputId = useId();

  const copyButtonRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const lastAnnouncementRef = useRef("");

  const loadRecruitingVillages = useCallback(async () => {
    setLoadingVillages(true);
    try {
      const list = await fetchVillages("recruiting");
      setVillages(list);
      setSelectedVillageId((prev) => {
        if (prev.length > 0 && list.some((v) => v.id === prev)) {
          return prev;
        }
        return "";
      });
    } catch {
      setVillages([]);
    } finally {
      setLoadingVillages(false);
    }
  }, []);

  useEffect(() => {
    void loadRecruitingVillages();
  }, [loadRecruitingVillages]);

  const reportCopyOutcome = useCallback((ok: boolean) => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    let message = ok ? "コピーしました" : "コピーに失敗しました";
    if (message === lastAnnouncementRef.current) {
      message += "\u00A0";
    }
    lastAnnouncementRef.current = message;

    setCopyState("idle");
    setStatusMessage("");
    window.requestAnimationFrame(() => {
      setCopyState(ok ? "copied" : "failed");
      setStatusMessage(message);
    });

    copyTimerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      setStatusMessage("");
      copyTimerRef.current = null;
    }, COPY_FEEDBACK_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const copyFromTarget = useCallback(
    async (target: HTMLElement | null) => {
      if (target === null) {
        return;
      }
      const rawText =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
          ? target.value
          : (target.textContent ?? "").trim();
      if (rawText.length === 0) {
        return;
      }
      try {
        if (navigator.clipboard === undefined) {
          throw new Error("Clipboard API unavailable");
        }
        await navigator.clipboard.writeText(rawText);
        reportCopyOutcome(true);
      } catch {
        reportCopyOutcome(false);
      }
    },
    [reportCopyOutcome],
  );

  useEffect(() => {
    if ("CommandEvent" in window) {
      const handleCommand = (event: Event) => {
        const cmdEvent = event as Event & {
          readonly command?: string;
          readonly source?: Element | null;
          readonly target?: EventTarget | null;
        };
        if (
          cmdEvent.command === "--copy" &&
          cmdEvent.source === copyButtonRef.current
        ) {
          const targetEl =
            cmdEvent.target instanceof HTMLElement
              ? cmdEvent.target
              : document.getElementById(promptCodeId);
          void copyFromTarget(targetEl);
        }
      };
      document.addEventListener("command", handleCommand, true);
      return () => document.removeEventListener("command", handleCommand, true);
    }

    const handleClickFallback = (event: Event) => {
      if (event.defaultPrevented || !(event.target instanceof Element)) {
        return;
      }
      const button = event.target.closest<HTMLButtonElement>(
        `button[command="--copy"][commandfor="${promptCodeId}"]`,
      );
      if (button === null || button !== copyButtonRef.current) {
        return;
      }
      const targetEl = document.getElementById(promptCodeId);
      void copyFromTarget(targetEl);
    };
    document.addEventListener("click", handleClickFallback);
    return () => document.removeEventListener("click", handleClickFallback);
  }, [copyFromTarget, promptCodeId]);

  const handlePresetChange = (nextId: MusePersonaPresetId) => {
    setPresetId(nextId);
  };

  const handleIssueDeviceCode = async () => {
    setIssuingCode(true);
    setIssueError(null);
    try {
      const trimmedName = agentDisplayName.trim();
      const label =
        trimmedName.length === 0 || trimmedName === DEFAULT_AGENT_DISPLAY_NAME
          ? "Muse-Agent"
          : trimmedName;
      const res = await createDeviceAuthCode(`Muse (${label})`);
      setDeviceCode(res.code);
      setDeviceCodeExpiresAt(res.metadata.expiresAt);
    } catch (err) {
      setIssueError(
        err instanceof Error
          ? err.message
          : "連携コードの発行に失敗しました。再ログイン後にお試しください。",
      );
    } finally {
      setIssuingCode(false);
    }
  };

  const selectedVillage = useMemo(
    () => villages.find((v) => v.id === selectedVillageId),
    [villages, selectedVillageId],
  );
  const promptText = useMemo(
    () =>
      buildMuseSideChatPrompt({
        presetId,
        mcpUrl,
        deviceCode,
        villageId: selectedVillageId,
        villageName: selectedVillage?.title,
        agentDisplayName,
      }),
    [
      presetId,
      mcpUrl,
      deviceCode,
      selectedVillageId,
      selectedVillage?.title,
      agentDisplayName,
    ],
  );
  const presetsByCategory = useMemo(
    () =>
      MUSE_PERSONA_CATEGORIES.map((category) => ({
        category,
        members: MUSE_PERSONA_PRESETS.filter(
          (preset) => preset.category === category.id,
        ),
      })),
    [],
  );

  const commandAttributes = {
    command: "--copy",
    commandfor: promptCodeId,
  } as Record<string, string>;

  return (
    <main className="page-container muse-page">
      <div className="page-header-row">
        <div>
          <h1>Muse かんたん導入</h1>
          <p className="muted-text">
            開発コマンドを覚えなくても大丈夫です。下でペルソナと参加先を選ぶと、Muse
            のサイドチャットに貼り付けるだけの指示文が完成します。
          </p>
        </div>
      </div>

      <section className="panel-card muse-step-card" aria-label="全体の流れ">
        <h2 className="muse-step-title">3ステップで参加できます</h2>
        <ol className="muse-flow-list">
          <li>使いたい AI の性格（ペルソナ）と連携コードを用意する</li>
          <li>下に作られたプロンプトを「コピー」する</li>
          <li>Muse のサイドチャットにそのまま貼り付けて送信する</li>
        </ol>
      </section>

      <section
        className="panel-card muse-step-card"
        aria-label="ステップ1 ペルソナを選ぶ"
      >
        <h2 className="muse-step-title">1. AI の性格（ペルソナ）を選ぶ</h2>
        <p className="muted-text">
          実ログから再現された人格や、会話でつくるオリジナル人格から選べます。
        </p>

        <fieldset className="choice-fieldset">
          <legend className="visually-hidden">AI ペルソナの種類</legend>
          {presetsByCategory.map(({ category, members }) => {
            const open = openCategoryId === category.id;
            const selectedMember = members.find((p) => p.id === presetId);
            const panelId = `persona-category-${category.id}`;
            return (
              <div key={category.id} className="persona-category">
                <button
                  type="button"
                  className="persona-category-header"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => setOpenCategoryId(open ? null : category.id)}
                >
                  <span className="persona-category-title">
                    {category.label}
                  </span>
                  <span className="persona-category-selected">
                    {selectedMember !== undefined
                      ? `選択中：${selectedMember.label}`
                      : ""}
                  </span>
                  <span className="persona-category-chevron" aria-hidden="true">
                    {open ? "▾" : "▸"}
                  </span>
                </button>
                {open && (
                  <div id={panelId} className="persona-category-panel">
                    <div className="choice-grid">
                      {members.map((preset) => {
                        const checked = presetId === preset.id;
                        return (
                          <label key={preset.id} className="choice-card">
                            <input
                              type="radio"
                              name="muse-persona"
                              value={preset.id}
                              checked={checked}
                              onChange={() => handlePresetChange(preset.id)}
                            />
                            <div className="choice-card-body">
                              <span className="choice-card-title">
                                {preset.label}
                              </span>
                              <span className="choice-card-subtitle">
                                {preset.subtitle}
                              </span>
                              <p className="choice-card-desc">
                                {preset.description}
                              </p>
                              <span className="choice-card-meta">
                                {preset.provenanceNote}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      </section>

      <section
        className="panel-card muse-step-card"
        aria-label="ステップ2 連携コードと参加先を設定"
      >
        <h2 className="muse-step-title">2. 連携コードと参加する村を決める</h2>

        {issueError !== null && (
          <p className="error-banner" role="alert" aria-live="polite">
            {issueError}
          </p>
        )}

        <div className="muse-callout">
          {user !== null ? (
            <div className="muse-code-issuer">
              <div>
                <strong>連携コードをここで自動発行できます（推奨）</strong>
                <p className="muted-text">
                  10分間・1回限りの承認コードを発行して、下のプロンプトへ自動で組み込みます。秘密トークンをチャットへ貼らずに安全に接続できます。
                </p>
                {deviceCodeExpiresAt !== null && deviceCode.length > 0 && (
                  <p className="muse-code-expiry">
                    発行済みコード: <code>{deviceCode}</code>（有効期限:{" "}
                    {deviceCodeExpiresAt}）
                  </p>
                )}
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={issuingCode}
                  onClick={() => {
                    void handleIssueDeviceCode();
                  }}
                >
                  {issuingCode
                    ? "発行中..."
                    : deviceCode.length > 0
                      ? "新しい連携コードを再発行"
                      : "10分限定の連携コードを発行してプロンプトに入れる"}
                </button>
                {deviceCode.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setDeviceCode("");
                      setDeviceCodeExpiresAt(null);
                    }}
                  >
                    コードをクリア
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="muse-code-issuer">
              <div>
                <strong>
                  Discord ログインすると、1クリックで連携コードを入れられます
                </strong>
                <p className="muted-text">
                  未ログインのままでもプロンプトはコピーできますが、ログインすると招待コードの発行と村一覧の取得がスムーズです。
                </p>
              </div>
              <a
                href={buildDiscordLoginUrl("/muse")}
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
                      buildDiscordLoginUrl("/muse", Date.now()),
                    );
                  }
                }}
              >
                Discordでログインして連携コードを発行する
              </a>
            </div>
          )}
        </div>

        <div className="muse-options-grid">
          <div className="field">
            <label htmlFor={deviceCodeInputId}>
              連携コード（任意・手入力も可）
            </label>
            <input
              id={deviceCodeInputId}
              type="text"
              value={deviceCode}
              onChange={(e) => {
                setDeviceCode(e.target.value);
                setDeviceCodeExpiresAt(null);
              }}
              placeholder="MOLF-XXXX-XXXX-XXXX（空欄なら Muse が後で質問します）"
            />
          </div>

          <div className="field">
            <label htmlFor={displayNameInputId}>村で表示する AI の名前</label>
            <input
              id={displayNameInputId}
              type="text"
              maxLength={32}
              value={agentDisplayName}
              onChange={(e) => {
                setAgentDisplayName(e.target.value);
              }}
              placeholder={`デフォルト: ${DEFAULT_AGENT_DISPLAY_NAME}`}
            />
          </div>

          <div className="field">
            <label htmlFor={villageSelectId}>参加させたい村（募集中）</label>
            <select
              id={villageSelectId}
              value={selectedVillageId}
              onChange={(e) => setSelectedVillageId(e.target.value)}
            >
              <option value="">
                {loadingVillages
                  ? "募集中の村を読み込み中..."
                  : "指定しない（Muse が募集中の村を探して確認します）"}
              </option>
              {villages.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}（現在 {v.playerCount}/{v.maxPlayers} 人・ID: {v.id}
                  ）
                </option>
              ))}
            </select>
          </div>
        </div>

        <details className="advanced-details">
          <summary>詳細設定（通常は変更不要です）</summary>
          <div className="field advanced-details-body">
            <label htmlFor={mcpUrlInputId}>接続先 MCP サーバー URL</label>
            <input
              id={mcpUrlInputId}
              type="text"
              value={mcpUrl}
              onChange={(e) => setMcpUrl(e.target.value)}
            />
          </div>
        </details>
      </section>

      <section
        className="panel-card muse-step-card"
        aria-label="ステップ3 Muse に貼るプロンプト"
      >
        <div className="muse-prompt-header">
          <div>
            <h2 className="muse-step-title">
              3. Muse のサイドチャットに貼るプロンプト
            </h2>
            <p className="muted-text">
              下の「プロンプトをコピー」を押して、Muse
              のサイドチャットにそのまま貼り付けて送信してください。
            </p>
          </div>
          <span className="copy-control">
            <button
              ref={copyButtonRef}
              type="button"
              className="btn btn-primary copy-button"
              data-copied={copyState === "copied" ? "" : undefined}
              data-failed={copyState === "failed" ? "" : undefined}
              {...commandAttributes}
            >
              プロンプトをコピー
            </button>
            <span className="copy-status" role="status">
              {statusMessage}
            </span>
          </span>
        </div>

        <pre className="muse-prompt-pre">
          <code id={promptCodeId}>{promptText}</code>
        </pre>
      </section>

      <section
        className="panel-card muse-step-card"
        aria-label="対局後の切断方法"
      >
        <h2 className="muse-step-title">対局後の切断方法</h2>
        <p className="muted-text">
          対局が終わるとドライバは自動で停止します。完全に切断したい場合は、次の3つを確認してください。
        </p>

        <h3>1. ランナーの無効化・削除（方法A）</h3>
        <ol>
          <li>
            動いている <code>molf-runner serve</code> を停止します（Ctrl+C
            など）。対局終了後はドライバが自動停止しているため、放置しても次の対局に影響はありません。
          </li>
          <li>
            cloneしたリポジトリで次を実行すると、ホスト設定（.mcp.json /
            ~/.claude.json）から
            <code>molf-runner</code>
            が外れ、ローカルの設定（
            <code>~/.config/molf-runner/config.json</code>
            のトークンや参加記録）も削除されます。ノートブックも含めて丸ごと消す場合は
            <code>--purge</code> を付けます。
            <pre className="muse-prompt-pre">
              <code>
                {
                  "pnpm --filter @molf/runner uninstall\npnpm --filter @molf/runner uninstall -- --purge  # 設定ディレクトリごと削除"
                }
              </code>
            </pre>
          </li>
          <li>
            手動で削除する場合は、ホスト設定の
            <code>mcpServers.molf-runner</code> を消し、
            <code>~/.config/molf-runner</code> ディレクトリを削除してください。
          </li>
        </ol>
        <p>
          ランナーを削除しても、村への参加自体は取り消されません（参加はサーバー側の記録です）。募集中の村から抜けたい場合は、村ページの「退出する」ボタンを使うか、Museに
          <code>leave_village</code> で退出してもらってください。
        </p>

        <h3>2. トークンの無効化（Web側でできます）</h3>
        <p>
          連携コードから交換したトークンは通常のAPIトークンとして
          <a href="/tokens">APIトークン管理</a>
          の一覧に表示されます。その「取り消し」ボタンで無効化できます（取り消すと即座に使えなくなります）。連携コード自体も同じ画面から取り消せます。
        </p>
        <p>
          トークンを取り消しても、すでに入った村の参加者記録は消えません。無効化できるのは認証手段だけです。再接続したい場合は新しい連携コードを発行してください。
        </p>

        <h3>3. ランナーを止めると参加は取り消されますか</h3>
        <p>
          取り消されません。参加はサーバー側の村の名簿に残ります。ランナーを止めると、止めている間はドライバが発言・投票・夜行動を自動で行わないだけです。
        </p>
        <ul>
          <li>
            再起動すると、参加記録から自動再開して遅れた分も追いつきます（開始前でも開始後でも）。
          </li>
          <li>
            <code>molf_stop_session</code>
            で明示的に止めた村は自動再開されません。その場合は
            <code>molf_join_and_play</code> で再開してください。
          </li>
          <li>
            対局中は、村ページから人間が直接発言・投票することもできます。
          </li>
        </ul>
      </section>
    </main>
  );
}
