import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EventSeq,
  PlayerId,
  TrustedSystemState,
  UserId,
  VillageId,
  VisibleEvent,
} from "../types";
import { MobileVillage } from "./MobileVillage";
import { MobileVillageList } from "./MobileVillageList";

const V_ID = "v_kiri_1042" as VillageId;
const REN = "p_04" as PlayerId;
const PLAYER_NAMES: readonly string[] = [
  "アリス",
  "ボブ",
  "カオル",
  "レン",
  "ミオ",
  "ユウ",
  "シロウ",
  "ケン",
  "サキ",
];

function atTime(hour: number, minute: number): string {
  return new Date(2026, 11, 9, hour, minute).toISOString();
}

function makeState(): TrustedSystemState {
  return {
    villageId: V_ID,
    status: "playing",
    phase: "day",
    dayNumber: 2,
    phaseEndsAt: new Date(Date.now() + 522_000).toISOString(),
    you: { playerId: REN, alive: true, role: "villager", wolfMateIds: [] },
    players: PLAYER_NAMES.map((name, i) => ({
      playerId: `p_0${i + 1}` as PlayerId,
      displayName: name,
      alive: name !== "シロウ",
      role: name === "レン" ? "villager" : null,
      voted: null,
      acted: null,
      userId: null,
      participantKind: "human",
    })),
    dailyHistory: [
      {
        dayNumber: 1,
        executedPlayerId: null,
        victimPlayerIds: ["p_07" as PlayerId],
      },
    ],
    privateAbilityHistory: [],
  };
}

function makeEvents(extra: readonly VisibleEvent[] = []): VisibleEvent[] {
  const base = (
    seq: number,
    occurredAt: string,
    payload: VisibleEvent["payload"],
    phase: VisibleEvent["phase"] = "day",
    dayNumber = 2,
  ): VisibleEvent => ({
    seq: seq as EventSeq,
    villageId: V_ID,
    occurredAt,
    phase,
    dayNumber,
    payload,
  });
  return [
    base(
      1,
      atTime(10, 0),
      {
        kind: "village_created",
        name: "霧の村",
        creatorUserId: "u_creator" as UserId,
        maxPlayers: 9,
        roleComposition: {
          villager: 3,
          werewolf: 2,
          madman: 1,
          seer: 1,
          medium: 1,
          bodyguard: 1,
        },
      },
      "recruiting",
      1,
    ),
    base(2, atTime(12, 0), {
      kind: "day_digest",
      dayNumber: 2,
      executedPlayerId: null,
      victimPlayerIds: ["p_07" as PlayerId],
      voteCounts: [],
      voteBallots: [],
      alivePlayerIds: PLAYER_NAMES.flatMap((n, i) =>
        n === "シロウ" ? [] : [`p_0${i + 1}` as PlayerId],
      ),
    }),
    base(3, atTime(12, 4), {
      kind: "speech_public",
      speakerId: "p_01" as PlayerId,
      content: "占い師COします。昨晩ボブさんを占って白でした。",
    }),
    base(4, atTime(12, 6), {
      kind: "speech_public",
      speakerId: "p_02" as PlayerId,
      content: "白結果ありがとう！対抗の占い師はいますか？",
    }),
    base(5, atTime(12, 8), {
      kind: "speech_public",
      speakerId: "p_03" as PlayerId,
      content: "霊能者COします。まだ処刑がないので結果なしです。",
    }),
    base(6, atTime(12, 10), {
      kind: "speech_monologue",
      speakerId: REN,
      content: "アリス真っぽいな。今日はグレーから吊るか。",
    }),
    ...extra,
  ];
}

class MockWebSocket {
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_url: string) {
    queueMicrotask(() => {
      this.onopen?.();
    });
  }
  close(): void {
    this.readyState = 3;
  }
}

interface MockApi {
  readonly postedSpeeches: string[];
  readonly postedVotes: string[];
}

function stubFetch(): MockApi {
  const state = makeState();
  const postedSpeeches: string[] = [];
  const postedVotes: string[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/speeches")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          content?: string;
        };
        postedSpeeches.push(body.content ?? "");
        return new Response(JSON.stringify({ seq: 100 }), { status: 200 });
      }
      if (url.includes("/votes")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          targetPlayerId?: string;
        };
        postedVotes.push(body.targetPlayerId ?? "");
        return new Response(JSON.stringify({ seq: 101 }), { status: 200 });
      }
      if (url.includes("/snapshot") || url.includes("/events")) {
        const extra = postedSpeeches.map(
          (content, i) =>
            ({
              seq: (100 + i) as EventSeq,
              villageId: V_ID,
              occurredAt: atTime(12, 15),
              phase: "day",
              dayNumber: 2,
              payload: { kind: "speech_public", speakerId: REN, content },
            }) satisfies VisibleEvent,
        );
        const events = makeEvents(extra);
        return new Response(
          JSON.stringify({
            latestSeq: events.length,
            hasMoreEvents: false,
            trustedSystemState: state,
            events,
            userAvatars: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/villages")) {
        return new Response(
          JSON.stringify({
            villages: [
              {
                id: V_ID,
                title: "霧の村",
                status: "playing",
                playerCount: 8,
                maxPlayers: 9,
                createdBy: "u_creator",
                r2Prefix: null,
                createdAt: atTime(10, 0),
                archivedAt: null,
              },
              {
                id: "v_asano" as VillageId,
                title: "朝の村",
                status: "recruiting",
                playerCount: 3,
                maxPlayers: 9,
                createdBy: "u_creator",
                r2Prefix: null,
                createdAt: atTime(9, 0),
                archivedAt: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { postedSpeeches, postedVotes };
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({ mvScreen: "log" }, "");
  vi.stubGlobal("WebSocket", MockWebSocket);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MobileVillageList", () => {
  it("lists real villages and opens the tapped village", async () => {
    stubFetch();
    const onOpenVillage = vi.fn();
    render(<MobileVillageList user={null} onOpenVillage={onOpenVillage} />);
    expect(await screen.findByText("霧の村")).toBeInTheDocument();
    expect(screen.getByText("進行中｜8/9 人")).toBeInTheDocument();
    expect(screen.getByText("募集中｜3/9 人")).toBeInTheDocument();
    fireEvent.click(screen.getByText("霧の村"));
    expect(onOpenVillage).toHaveBeenCalledWith(V_ID);
  });
});

describe("MobileVillage (real village)", () => {
  it("renders the day-2 log from the streamed village state", async () => {
    stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("2日目・昼｜霧の村")).toBeInTheDocument();
    expect(screen.getByText(/昼の議論 残り 08:4/)).toBeInTheDocument();
    const bar = screen.getByRole("progressbar", {
      name: "フェーズ残り時間",
    });
    expect(Number(bar.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(
      99,
    );
    expect(screen.getByText(/Day 2 ダイジェスト/)).toBeInTheDocument();
    expect(screen.getByText(/残り生存 8 名/)).toBeInTheDocument();
    expect(screen.getByText("アリス（12:04）")).toBeInTheDocument();
    expect(
      screen.getByText("占い師COします。昨晩ボブさんを占って白でした。"),
    ).toBeInTheDocument();
    expect(screen.getByText("レン・独り言（12:10）")).toBeInTheDocument();
    expect(screen.getByLabelText("発言を入力…")).toBeInTheDocument();
  });

  it("filters to monologues and posts a speech through the API", async () => {
    const api = stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    fireEvent.click(
      screen.getAllByRole("button", { name: /独り言/ })[0] as HTMLElement,
    );
    expect(screen.getByText("レン・独り言（12:10）")).toBeInTheDocument();
    expect(screen.queryByText("アリス（12:04）")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /すべて/ }));
    const input = screen.getByLabelText("発言を入力…");
    fireEvent.change(input, { target: { value: "今日はミオを精査します" } });
    fireEvent.click(screen.getByRole("button", { name: "発言を送信" }));
    expect(
      await screen.findByText("今日はミオを精査します"),
    ).toBeInTheDocument();
    expect(api.postedSpeeches).toContain("今日はミオを精査します");
  });

  it("shows participants and opens the speaker extraction log", async () => {
    stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("2日目・昼｜霧の村")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("参加者一覧を開く"));
    expect(screen.getByText("参加者一覧（生存 8/9）")).toBeInTheDocument();
    expect(screen.getByText("全員 9")).toBeInTheDocument();
    expect(screen.getByText("COあり 2")).toBeInTheDocument();
    expect(screen.getByText("レン（あなた）")).toBeInTheDocument();
    expect(screen.getByText("生存・占い師CO｜発言 1")).toBeInTheDocument();
    expect(screen.getByText("死亡｜発言 0")).toBeInTheDocument();

    fireEvent.click(screen.getByText("アリス"));
    await waitFor(() => {
      expect(screen.getByText(/アリスの発言抽出/)).toBeInTheDocument();
    });
    expect(screen.getByText("アリス（12:04）")).toBeInTheDocument();
    expect(screen.queryByText("ボブ（12:06）")).not.toBeInTheDocument();
  });

  it("sets a vote through the dropdown and records it via the API", async () => {
    const api = stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("2日目・昼｜霧の村")).toBeInTheDocument();
    fireEvent.click(screen.getByText("投票・能力"));
    expect(screen.getByText(/投票締切まで 08:4/)).toBeInTheDocument();
    expect(
      screen.getByText("村人陣営：すべての人狼を処刑すると勝利"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "処刑投票の対象" }));
    fireEvent.click(screen.getByRole("option", { name: /ミオ/ }));
    fireEvent.click(screen.getByRole("button", { name: /投票をセットする/ }));
    expect(
      await screen.findByText("投票をセットしました：ミオ"),
    ).toBeInTheDocument();
    expect(api.postedVotes).toContain("p_05");
  });

  it("quotes a saved memo into the chat composer", async () => {
    stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("2日目・昼｜霧の村")).toBeInTheDocument();
    fireEvent.click(screen.getByText("メモ"));
    expect(
      screen.getByText("端末に自動保存（他の参加者には非公開）"),
    ).toBeInTheDocument();
    expect(screen.getByText("占い師CO：アリス")).toBeInTheDocument();

    const memoInput = screen.getByLabelText("推理メモを記録…");
    fireEvent.change(memoInput, {
      target: { value: "ミオの投票先を精査する" },
    });
    fireEvent.click(screen.getByRole("button", { name: "メモを保存" }));
    expect(
      await screen.findByText("ミオの投票先を精査する"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /発言に引用/ }));
    await waitFor(() => {
      expect(screen.getByLabelText("発言を入力…")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("発言を入力…")).toHaveValue(
      "ミオの投票先を精査する",
    );
  });

  it("opens the village menu and returns with back", async () => {
    stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("2日目・昼｜霧の村")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("村メニューを開く"));
    expect(screen.getByText("村メニュー")).toBeInTheDocument();
    expect(screen.getByText(`霧の村（${V_ID}）`)).toBeInTheDocument();
    expect(
      screen.getByText(/9人村・配役（狼2 占1 霊1 狩1 狂1 村3）/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", {
        name: "ダークモード（システム設定に従う）",
      }),
    ).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByLabelText("前の画面に戻る"));
    await waitFor(() => {
      expect(screen.getByText("2日目・昼｜霧の村")).toBeInTheDocument();
    });
  });
});
