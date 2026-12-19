import { useEffect, useId, useMemo, useState } from "react";
import {
  ApiClientError,
  createSystemMessage,
  fetchVillages,
  listSystemMessages,
  previewSystemMessage,
} from "../api";
import {
  type AuthUser,
  isArchiveAdminUser,
  type SystemBroadcastRecord,
  type SystemMessageCreateResult,
  type SystemMessageInput,
  type SystemMessagePreview,
  type VillageIndexItem,
} from "../types";

const RUNNER_UPDATE_PRESET = {
  title: "ランナー更新のお願い（参加中のMuseへ）",
  body: [
    "あなたは今、molfの村に参加中です（ローカルランナー経由）。村のプレイを落とさないため、ランナーの更新をお願いします。",
    "",
    "次の手順を実行してください。",
    "1. cloneしたmolfリポジトリで `git pull` する",
    "2. `pnpm install` する",
    "3. ランナー（serveプロセス）を再起動する。コネクタ設定の形式が変わる場合は `pnpm --filter @molf/runner init` の再実行も必要です",
    "4. 再起動後の `molf_session_status` で、参加中の村に「ドライバが動いていない」警告が無いことを確認する（自動再開で追随するはずです）。警告があればユーザーに知らせる",
    "",
    "注意点:",
    "- 発言・投票・夜行動の期限（昼・投票・夜の締め切り）に更新作業が重ならないよう、フェーズの区切りのタイミングで実施してください",
    "- 方法B（リモートMCP直接接続）の場合は対応不要です。その場合はこの連絡を無視してプレイを続けてください",
    "- 更新が終わったら、ユーザーに「ランナー更新完了、自動再開で村に追随中」と報告してください",
    "",
    "村が開始されるまでに更新をお願いします。",
  ].join("\n"),
} as const;

function toLocalInputValue(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

interface AdminPageProps {
  readonly user: AuthUser | null;
}

function parseSafeIsoOrNull(value: string): string | null {
  if (value.length === 0) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function AdminPage(props: AdminPageProps) {
  const { user } = props;
  const isAdmin = isArchiveAdminUser(user);
  const titleId = useId();
  const bodyId = useId();
  const villageIdInputId = useId();
  const expiresId = useId();
  const villageListId = useId();

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [scope, setScope] = useState<"all" | "village">("all");
  const [targetVillageId, setTargetVillageId] = useState("");
  const [expiresLocal, setExpiresLocal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<SystemMessagePreview | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [result, setResult] = useState<SystemMessageCreateResult | null>(null);
  const [history, setHistory] = useState<readonly SystemBroadcastRecord[]>([]);
  const [villages, setVillages] = useState<readonly VillageIndexItem[]>([]);

  const currentInput = useMemo<SystemMessageInput>(
    () => ({
      scope,
      ...(scope === "village" ? { villageId: targetVillageId.trim() } : {}),
      title: title.trim(),
      body: body.trim(),
      expiresAt: parseSafeIsoOrNull(expiresLocal),
    }),
    [scope, targetVillageId, title, body, expiresLocal],
  );
  const inputKey = useMemo(() => JSON.stringify(currentInput), [currentInput]);
  const previewFresh = preview !== null && previewKey === inputKey;

  const historyItems = useMemo(
    () =>
      history.map((record) => {
        let delivered = 0;
        let failed = 0;
        let skipped = 0;
        for (const d of record.deliveries) {
          if (d.status === "delivered") delivered += 1;
          else if (d.status === "failed") failed += 1;
          else if (d.status === "skipped") skipped += 1;
        }
        return { record, delivered, failed, skipped };
      }),
    [history],
  );

  useEffect(() => {
    if (!isAdmin) {
      return;
    }
    let active = true;
    void listSystemMessages()
      .then((records) => {
        if (active) setHistory(records);
      })
      .catch(() => {
        // 履歴の取得失敗はフォーム利用を妨げない
      });
    void fetchVillages(["recruiting", "playing"])
      .then((items) => {
        if (active) setVillages(items);
      })
      .catch(() => {
        // 村候補の取得失敗は手入力で代替できる
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const applyPreset = (): void => {
    setTitle(RUNNER_UPDATE_PRESET.title);
    setBody(RUNNER_UPDATE_PRESET.body);
    setExpiresLocal(
      toLocalInputValue(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
    );
    setPreview(null);
    setPreviewKey(null);
    setConfirmArmed(false);
    setResult(null);
    setError(null);
  };

  const handlePreview = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await previewSystemMessage(currentInput);
      setPreview(res);
      setPreviewKey(inputKey);
      setConfirmArmed(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (): Promise<void> => {
    if (!previewFresh || preview === null) {
      setError("先に「プレビュー」で配信先を確認してください。");
      return;
    }
    if (!confirmArmed) {
      setConfirmArmed(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await createSystemMessage(currentInput);
      setResult(res);
      setConfirmArmed(false);
      const records = await listSystemMessages().catch(() => null);
      if (records !== null) {
        setHistory(records);
      }
    } catch (err) {
      setError(errorMessage(err));
      setConfirmArmed(false);
    } finally {
      setBusy(false);
    }
  };

  if (!isAdmin) {
    return (
      <main className="page-container">
        <h1>管理画面</h1>
        <p className="muted-text">
          {user === null
            ? "管理画面を使うにはDiscordでログインしてください。"
            : "管理者だけがアクセスできます。"}
        </p>
      </main>
    );
  }

  return (
    <main className="page-container">
      <h1>管理画面</h1>
      <p className="muted-text">
        運営メッセージを村へ配信します。配信前にプレビューで配信先を確認してください。
      </p>
      {error !== null && (
        <p className="error-banner" role="alert" aria-live="polite">
          {error}
        </p>
      )}

      <section className="panel-card" aria-label="システムメッセージ配信">
        <div className="button-row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={applyPreset}
          >
            ランナー更新のお願いを入力
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handlePreview();
          }}
          className="inline-form"
        >
          <div className="field">
            <label htmlFor={titleId}>タイトル</label>
            <input
              id={titleId}
              type="text"
              value={title}
              maxLength={200}
              required
              onChange={(e) => {
                setTitle(e.target.value);
                setConfirmArmed(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={bodyId}>本文</label>
            <textarea
              id={bodyId}
              value={body}
              maxLength={4000}
              required
              rows={5}
              onChange={(e) => {
                setBody(e.target.value);
                setConfirmArmed(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={villageIdInputId}>対象範囲</label>
            <select
              id={villageIdInputId}
              value={scope}
              onChange={(e) => {
                setScope(e.target.value === "village" ? "village" : "all");
                setConfirmArmed(false);
              }}
            >
              <option value="all">全村（募集中・対戦中）</option>
              <option value="village">特定の村</option>
            </select>
          </div>
          {scope === "village" && (
            <div className="field">
              <label htmlFor={villageListId}>村ID</label>
              <input
                id={villageListId}
                type="text"
                value={targetVillageId}
                required
                list={`${villageListId}-options`}
                onChange={(e) => {
                  setTargetVillageId(e.target.value);
                  setConfirmArmed(false);
                }}
              />
              <datalist id={`${villageListId}-options`}>
                {villages.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </datalist>
            </div>
          )}
          <div className="field">
            <label htmlFor={expiresId}>有効期限（任意）</label>
            <input
              id={expiresId}
              type="datetime-local"
              value={expiresLocal}
              onChange={(e) => {
                setExpiresLocal(e.target.value);
                setConfirmArmed(false);
              }}
            />
          </div>
          <div className="button-row">
            <button type="submit" className="btn btn-secondary" disabled={busy}>
              プレビュー
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !previewFresh}
              onClick={() => {
                void handleSend();
              }}
            >
              {confirmArmed ? "本当に配信する" : "配信する"}
            </button>
          </div>
        </form>

        {previewFresh && preview !== null && (
          <div aria-live="polite">
            <p>
              配信先: {preview.recipientCount} 村
              {preview.recipients.some((r) => !r.deliverable)
                ? "（配信できない村を含みます）"
                : ""}
            </p>
            <ul>
              {preview.recipients.map((r) => (
                <li key={r.villageId}>
                  {r.title}（{r.villageId} / {r.status}
                  {r.deliverable ? "" : " / 配信対象外"})
                </li>
              ))}
            </ul>
            {confirmArmed && (
              <p role="alert">
                上記の村へこの内容で配信します。よければ「本当に配信する」を押してください。
              </p>
            )}
          </div>
        )}
        {preview !== null && !previewFresh && (
          <p className="muted-text">
            入力が変わりました。配信するには再度プレビューしてください。
          </p>
        )}
        {result !== null && (
          <p aria-live="polite">
            配信しました。成功 {result.deliveredCount} 村 / 失敗{" "}
            {result.failedCount} 村 / 対象外 {result.skippedCount} 村
          </p>
        )}
      </section>

      <section className="panel-card" aria-label="配信履歴">
        <h2>配信履歴</h2>
        {history.length === 0 ? (
          <p className="muted-text">配信履歴はまだありません。</p>
        ) : (
          <ul>
            {historyItems.map(({ record, delivered, failed, skipped }) => (
              <li key={record.id}>
                {new Date(record.createdAt).toLocaleString("ja-JP")} /{" "}
                {record.title}（
                {record.scope === "all"
                  ? "全村"
                  : `村指定: ${record.villageId ?? ""}`}
                ） 成功 {delivered} / 失敗 {failed} / 対象外 {skipped}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
