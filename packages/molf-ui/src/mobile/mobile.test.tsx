import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AuthUser,
  EventSeq,
  PersonaId,
  PlayerId,
  TrustedSystemState,
  UserId,
  VillageId,
  VisibleEvent,
} from "../types";
import { DEFAULT_VILLAGE_COMPOSITION } from "../village-helpers";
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
    config: {
      roleComposition: {
        villager: 4,
        werewolf: 1,
        madman: 1,
        seer: 1,
        medium: 0,
        bodyguard: 1,
      },
      dayDurationMs: 300_000,
      voteDurationMs: 60_000,
      nightDurationMs: 60_000,
      openVote: true,
    },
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

function makeAuthUser(displayName = "テストユーザー"): AuthUser {
  return {
    userId: "u_mobile_1",
    discordUserId: "1",
    displayName,
    avatarUrl: null,
    role: "player",
    authMethod: "discord_oauth",
  };
}

function makeRecruitingState(): TrustedSystemState {
  const base = makeState();
  return {
    ...base,
    status: "recruiting",
    phase: "recruiting",
    you: { playerId: null, alive: null, role: null, wolfMateIds: [] },
  };
}

function makeEndedState(): TrustedSystemState {
  return { ...makeState(), status: "epilogue", phase: "epilogue" };
}

function makeDeadState(): TrustedSystemState {
  const base = makeState();
  return {
    ...base,
    phase: "vote",
    you: { ...base.you, alive: false },
    players: base.players.map((p) =>
      p.playerId === REN ? { ...p, alive: false } : p,
    ),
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
  readonly postedSpeechChannels: string[];
  readonly postedVotes: string[];
  readonly postedJoins: string[];
  readonly postedSettings: Record<string, unknown>[];
  readonly createdVillages: Record<string, unknown>[];
}

interface StubFetchOptions {
  readonly state?: TrustedSystemState;
  readonly extraEvents?: readonly VisibleEvent[];
  readonly userAvatars?: Readonly<Record<string, string>>;
  readonly personaNames?: Readonly<Record<string, string>>;
}

const ALICE_AVATAR_URL = "https://cdn.discordapp.com/avatars/200/alice.png";
const SELF_AVATAR_URL = "https://cdn.discordapp.com/avatars/100/ren.png";

function makeStateWithAvatars(): TrustedSystemState {
  const base = makeState();
  return {
    ...base,
    players: base.players.map((p) => {
      if (p.playerId === "p_01") {
        return { ...p, userId: "u_discord_200" as UserId };
      }
      if (p.playerId === "p_03") {
        return {
          ...p,
          userId: "u_bot_300" as UserId,
          participantKind: "ai_agent" as const,
        };
      }
      return p;
    }),
  };
}

function stubFetch(options: StubFetchOptions = {}): MockApi {
  const state = options.state ?? makeState();
  const postedSpeeches: string[] = [];
  const postedSpeechChannels: string[] = [];
  const postedVotes: string[] = [];
  const postedJoins: string[] = [];
  const postedSettings: Record<string, unknown>[] = [];
  const createdVillages: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/settings")) {
        postedSettings.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/speeches")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          content?: string;
          channel?: string;
        };
        postedSpeeches.push(body.content ?? "");
        postedSpeechChannels.push(body.channel ?? "");
        return new Response(JSON.stringify({ seq: 100 }), { status: 200 });
      }
      if (url.includes("/votes")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          targetPlayerId?: string;
        };
        postedVotes.push(body.targetPlayerId ?? "");
        return new Response(JSON.stringify({ seq: 101 }), { status: 200 });
      }
      if (url.includes("/join")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          displayName?: string;
        };
        postedJoins.push(body.displayName ?? "");
        return new Response(
          JSON.stringify({
            playerId: REN,
            latestSeq: 6,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: makeEvents(),
            userAvatars: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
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
        const events = makeEvents([...extra, ...(options.extraEvents ?? [])]);
        return new Response(
          JSON.stringify({
            latestSeq: events.length,
            hasMoreEvents: false,
            trustedSystemState: state,
            events,
            userAvatars: options.userAvatars ?? {},
            personaNames: options.personaNames ?? {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/villages")) {
        if ((init?.method ?? "GET").toUpperCase() === "POST") {
          createdVillages.push(
            JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
          );
          return new Response(JSON.stringify({ villageId: "v_created_01" }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }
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
  return {
    postedSpeeches,
    postedSpeechChannels,
    postedVotes,
    postedJoins,
    postedSettings,
    createdVillages,
  };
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
    expect(
      screen.getByRole("button", { name: /アクティブ/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("進行中｜8/9 人")).toBeInTheDocument();
    expect(screen.getByText("募集中｜3/9 人")).toBeInTheDocument();
    fireEvent.click(screen.getByText("霧の村"));
    expect(onOpenVillage).toHaveBeenCalledWith(V_ID);
  });

  it("creates a village with DEFAULT_VILLAGE_COMPOSITION on mobile", async () => {
    const api = stubFetch();
    const onOpenVillage = vi.fn();
    render(
      <MobileVillageList user={makeAuthUser()} onOpenVillage={onOpenVillage} />,
    );
    expect(await screen.findByText("霧の村")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "新しい村を作成" }));
    fireEvent.change(screen.getByLabelText("新しい村の名前"), {
      target: { value: "モバイル新規村" },
    });
    fireEvent.click(screen.getByRole("button", { name: "作成" }));
    await waitFor(() =>
      expect(onOpenVillage).toHaveBeenCalledWith("v_created_01"),
    );
    expect(api.createdVillages).toHaveLength(1);
    expect(api.createdVillages[0]?.roleComposition).toEqual(
      DEFAULT_VILLAGE_COMPOSITION,
    );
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

  it("lets the creator edit village settings while recruiting on mobile", async () => {
    const base = makeRecruitingState();
    const state: TrustedSystemState = {
      ...base,
      creatorUserId: makeAuthUser().userId as UserId,
      players: base.players.slice(0, 3),
    };
    const api = stubFetch({ state });
    render(<MobileVillage villageId={V_ID} user={makeAuthUser()} />);
    const dayInput = await screen.findByLabelText("昼（議論）の時間（秒）");
    fireEvent.change(dayInput, { target: { value: "240" } });
    fireEvent.click(screen.getByRole("button", { name: "設定を変更する" }));
    await waitFor(() => expect(api.postedSettings).toHaveLength(1));
    expect(api.postedSettings[0]).toMatchObject({
      dayDurationMs: 240000,
      openVote: true,
    });
    expect(
      await screen.findByText("村の設定を変更しました。"),
    ).toBeInTheDocument();
  });

  it("blocks saving a composition smaller than the participant count on mobile", async () => {
    const state: TrustedSystemState = {
      ...makeRecruitingState(),
      creatorUserId: makeAuthUser().userId as UserId,
    };
    stubFetch({ state });
    render(<MobileVillage villageId={V_ID} user={makeAuthUser()} />);
    expect(
      await screen.findByText(
        /現在の参加者（9名）より少ない配役には設定できません/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "設定を変更する" }),
    ).toBeDisabled();
  });

  it("does not show the settings editor to non-creators on mobile", async () => {
    const state: TrustedSystemState = {
      ...makeRecruitingState(),
      creatorUserId: "u_someone_else" as UserId,
    };
    stubFetch({ state });
    render(<MobileVillage villageId={V_ID} user={makeAuthUser()} />);
    expect(await screen.findByLabelText("村内での表示名")).toBeInTheDocument();
    expect(screen.queryByText("村の設定を変更")).not.toBeInTheDocument();
  });

  it("lets a recruiting participant post a public speech on mobile", async () => {
    const base = makeState();
    const state: TrustedSystemState = {
      ...makeRecruitingState(),
      you: base.you,
    };
    const api = stubFetch({ state });
    render(<MobileVillage villageId={V_ID} user={makeAuthUser()} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();

    const input = screen.getByLabelText("発言を入力…");
    fireEvent.change(input, { target: { value: "よろしくお願いします！" } });
    fireEvent.click(screen.getByRole("button", { name: "発言を送信" }));
    expect(
      await screen.findByText("よろしくお願いします！"),
    ).toBeInTheDocument();
    expect(api.postedSpeechChannels).toContain("public");
  });

  it("lets a dead epilogue participant post as public (not grave) on mobile", async () => {
    const base = makeEndedState();
    const state: TrustedSystemState = {
      ...base,
      you: { ...base.you, alive: false },
      players: base.players.map((p) =>
        p.playerId === REN ? { ...p, alive: false } : p,
      ),
    };
    const api = stubFetch({ state });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();

    const input = screen.getByLabelText("発言を入力…");
    fireEvent.change(input, { target: { value: "お疲れさまでした！" } });
    fireEvent.click(screen.getByRole("button", { name: "発言を送信" }));
    expect(await screen.findByText("お疲れさまでした！")).toBeInTheDocument();
    expect(api.postedSpeechChannels).toEqual(["public"]);
  });

  it("shows each participant's persona name in the epilogue participants list", async () => {
    const base = makeEndedState();
    const state: TrustedSystemState = {
      ...base,
      players: base.players.map((p, i) =>
        i === 1
          ? {
              ...p,
              personaId: "log-euro-01" as PersonaId,
              participantKind: "ai_agent" as const,
            }
          : i === 2
            ? {
                ...p,
                personaId: "vanilla-standard-01" as PersonaId,
                participantKind: "ai_agent" as const,
              }
            : p,
      ),
    };
    stubFetch({
      state,
      personaNames: { "log-euro-01": "ゆーろ（実ログ抽出）" },
    });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("参加者一覧を開く"));
    expect(screen.getByText("参加者一覧（生存 8/9）")).toBeInTheDocument();
    expect(screen.getByText(/人格: ゆーろ（実ログ抽出）/)).toBeInTheDocument();
    expect(screen.getByText(/人格: Vanilla（標準）/)).toBeInTheDocument();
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

  it("shows Discord avatars in the log and participants like the desktop view", async () => {
    stubFetch({
      state: makeStateWithAvatars(),
      userAvatars: { u_discord_200: ALICE_AVATAR_URL },
    });
    const { container } = render(
      <MobileVillage
        villageId={V_ID}
        user={{ ...makeAuthUser(), avatarUrl: SELF_AVATAR_URL }}
      />,
    );
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    expect(
      container.querySelector(`img[src="${ALICE_AVATAR_URL}"]`),
    ).toBeInTheDocument();
    // 独り言でもプレイヤーのアイコンを表示する
    expect(
      container.querySelector(`img[src="${SELF_AVATAR_URL}"]`),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("参加者一覧を開く"));
    expect(screen.getByText("参加者一覧（生存 8/9）")).toBeInTheDocument();
    expect(
      container.querySelector(`img[src="${ALICE_AVATAR_URL}"]`),
    ).toBeInTheDocument();
    // 自分は userAvatars に無くてもログインUserのavatarUrlで表示する
    expect(
      container.querySelector(`img[src="${SELF_AVATAR_URL}"]`),
    ).toBeInTheDocument();
    // avatarUrl を持たないAI参加者はPC版と同じAIアイコンになる
    expect(container.querySelector(".avatar-ai")).toBeInTheDocument();
  });

  it("shows the PC epilogue title instead of the day/phase title after the game ends", async () => {
    stubFetch({ state: makeEndedState() });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(
      await screen.findByText("エピローグ（Day 2 で決着）｜霧の村"),
    ).toBeInTheDocument();
    expect(screen.queryByText("2日目・昼｜霧の村")).not.toBeInTheDocument();
    expect(screen.queryByText(/昼の議論 残り/)).not.toBeInTheDocument();
  });

  it("auto-hides log chrome on scroll down and reveals it on scroll up or tap", async () => {
    stubFetch();
    const { container } = render(
      <MobileVillage villageId={V_ID} user={null} />,
    );
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    const root = container.querySelector(".mv-root");
    const body = container.querySelector(".mv-body");
    if (root === null || body === null) {
      throw new Error("log body not found");
    }
    const scrollBodyTo = (top: number) => {
      fireEvent.touchMove(body);
      Object.defineProperty(body, "scrollTop", {
        value: top,
        configurable: true,
      });
      fireEvent.scroll(body);
    };

    scrollBodyTo(300);
    await waitFor(() => {
      expect(root.className).toContain("mv-root--chrome-hidden");
    });
    expect(document.querySelector("header")?.hasAttribute("inert")).toBe(true);

    scrollBodyTo(120);
    await waitFor(() => {
      expect(root.className).not.toContain("mv-root--chrome-hidden");
    });

    scrollBodyTo(300);
    await waitFor(() => {
      expect(root.className).toContain("mv-root--chrome-hidden");
    });
    fireEvent.click(body);
    expect(root.className).not.toContain("mv-root--chrome-hidden");
  });

  it("does not oscillate log chrome on clamp scroll events after hiding at the bottom", async () => {
    stubFetch();
    const { container } = render(
      <MobileVillage villageId={V_ID} user={null} />,
    );
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    const root = container.querySelector(".mv-root");
    const body = container.querySelector(".mv-body");
    if (root === null || body === null) {
      throw new Error("log body not found");
    }
    const setScrollTop = (top: number) => {
      Object.defineProperty(body, "scrollTop", {
        value: top,
        configurable: true,
      });
    };
    const gestureScrollTo = (top: number) => {
      fireEvent.touchMove(body);
      setScrollTop(top);
      fireEvent.scroll(body);
    };
    const clampScrollTo = (top: number) => {
      setScrollTop(top);
      fireEvent.scroll(body);
    };

    gestureScrollTo(300);
    await waitFor(() => {
      expect(root.className).toContain("mv-root--chrome-hidden");
    });

    // chromeを隠すとログコンテナが伸び、最下部付近ではscrollTopが
    // アニメーションに沿って段階的にクランプされる（ユーザーのジェスチャなし）
    for (const top of [282, 264, 246, 228, 210]) {
      clampScrollTo(top);
    }
    expect(root.className).toContain("mv-root--chrome-hidden");

    // 実際に上にスクロールしたらchromeは戻る
    gestureScrollTo(150);
    await waitFor(() => {
      expect(root.className).not.toContain("mv-root--chrome-hidden");
    });
  });

  it("does not hide log chrome on programmatic scroll during load", async () => {
    stubFetch();
    const { container } = render(
      <MobileVillage villageId={V_ID} user={null} />,
    );
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    const root = container.querySelector(".mv-root");
    const body = container.querySelector(".mv-body");
    if (root === null || body === null) {
      throw new Error("log body not found");
    }
    // ロード時の自動スクロール（最下部への移動）はジェスチャなしのscrollイベントで届く
    Object.defineProperty(body, "scrollTop", {
      value: 300,
      configurable: true,
    });
    fireEvent.scroll(body);
    expect(root.className).not.toContain("mv-root--chrome-hidden");
  });

  it("opens the search dialog from the log appbar icon, not the village menu", async () => {
    stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    expect(screen.queryByLabelText("発言フィルター")).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("ログを検索"));
    expect(screen.getByLabelText("ログ検索キーワード")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    fireEvent.click(screen.getByLabelText("村メニューを開く"));
    expect(screen.getByText("村メニュー")).toBeInTheDocument();
    expect(
      screen.queryByText("ログ検索・日付ジャンプ"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("発言フィルター・アンカー設定"),
    ).not.toBeInTheDocument();
  });

  it("color-codes log rows by channel like the desktop timeline", async () => {
    stubFetch();
    const { container } = render(
      <MobileVillage villageId={V_ID} user={null} />,
    );
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    expect(container.querySelector(".mv-row--tone-public")).not.toBeNull();
    const monologueRow = container.querySelector(".mv-row--tone-monologue");
    expect(monologueRow).not.toBeNull();
    expect(monologueRow?.textContent).toContain("レン・独り言");
    expect(container.querySelector(".mv-row--tone-system")).not.toBeNull();
  });

  it("opens the village menu and returns with back", async () => {
    stubFetch();
    const { container } = render(
      <MobileVillage villageId={V_ID} user={null} />,
    );
    expect(await screen.findByText("2日目・昼｜霧の村")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("村メニューを開く"));
    expect(screen.getByText("村メニュー")).toBeInTheDocument();
    expect(screen.getByText("霧の村")).toBeInTheDocument();
    expect(container.querySelector(".mv-village-id")?.textContent).toBe(V_ID);
    expect(screen.queryByText(`霧の村（${V_ID}）`)).not.toBeInTheDocument();
    expect(
      screen.getByText(/8人村・配役（狼1 占1 霊0 狩1 狂1 村4）/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("switch", {
        name: "ダークモード（システム設定に従う）",
      }),
    ).toBeNull();
    expect(screen.queryByText("ダークモード")).not.toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "更新通知を受け取る" }),
    ).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByLabelText("前の画面に戻る"));
    await waitFor(() => {
      expect(screen.getByText("2日目・昼｜霧の村")).toBeInTheDocument();
    });
  });
});

describe("MobileVillage (status modes)", () => {
  it("shows the join form and disables the vote tab while recruiting", async () => {
    const api = stubFetch({ state: makeRecruitingState() });
    render(
      <MobileVillage
        villageId={V_ID}
        user={makeAuthUser("モバイルユーザー")}
      />,
    );
    expect(
      await screen.findByText("募集中（開始待ち）｜霧の村"),
    ).toBeInTheDocument();
    const joinInput = screen.getByLabelText("村内での表示名");
    expect(joinInput).toHaveValue("モバイルユーザー");
    expect(screen.queryByLabelText("発言を入力…")).not.toBeInTheDocument();
    const voteNav = screen.getByText("投票・能力").closest("button");
    expect(voteNav).toBeDisabled();
    expect(voteNav).toHaveAttribute("aria-disabled", "true");
    expect(voteNav?.className).toContain("mv-navitem--disabled");
    expect(voteNav).toHaveAttribute(
      "title",
      expect.stringContaining("投票は利用できません"),
    );

    fireEvent.change(joinInput, { target: { value: "  参加太郎  " } });
    fireEvent.click(screen.getByRole("button", { name: "参加する" }));
    expect(await screen.findByText("村へ参加しました。")).toBeInTheDocument();
    expect(api.postedJoins).toEqual(["参加太郎"]);

    fireEvent.click(voteNav as HTMLElement);
    expect(screen.getByLabelText("村内での表示名")).toBeInTheDocument();
  });

  it("shows an error when joining with an empty name", async () => {
    const api = stubFetch({ state: makeRecruitingState() });
    render(<MobileVillage villageId={V_ID} user={makeAuthUser("")} />);
    expect(
      await screen.findByText("募集中（開始待ち）｜霧の村"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("村内での表示名")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "参加する" }));
    expect(
      await screen.findByText("参加時の表示名を入力してください。"),
    ).toBeInTheDocument();
    expect(api.postedJoins).toEqual([]);
  });

  it("shows joined waiting controls while recruiting", async () => {
    stubFetch({
      state: {
        ...makeState(),
        status: "recruiting",
        phase: "recruiting",
      },
    });
    render(<MobileVillage villageId={V_ID} user={makeAuthUser()} />);
    expect(await screen.findByText(/参加済みです/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ゲームを開始する" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "退出する" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("村内での表示名")).not.toBeInTheDocument();
    // 募集中でも参加者は公開発言できる
    expect(screen.getByLabelText("発言を入力…")).toBeInTheDocument();
  });

  it("shows vote history only on the vote screen after the game ends", async () => {
    stubFetch({ state: makeEndedState() });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByLabelText("発言を入力…")).toBeInTheDocument();
    fireEvent.click(screen.getByText("投票・能力"));
    expect(screen.getByText("過去の投票履歴")).toBeInTheDocument();
    expect(screen.getByText("終局（全公開）")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /投票をセットする/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "処刑投票の対象" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/投票締切まで/)).not.toBeInTheDocument();
  });

  it("does not navigate when a chat message is tapped", async () => {
    stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    const body = screen.getByText(
      "占い師COします。昨晩ボブさんを占って白でした。",
    );
    fireEvent.click(body);
    expect(screen.queryByText(/参加者一覧（生存/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("発言を入力…")).toBeInTheDocument();
    expect(body.closest(".mv-row")?.tagName).toBe("DIV");
  });

  it("renders long chat bodies with the full-text class", async () => {
    const longBody = "これは長い発言です。".repeat(12);
    stubFetch({
      extraEvents: [
        {
          seq: 7 as EventSeq,
          villageId: V_ID,
          occurredAt: atTime(12, 12),
          phase: "day",
          dayNumber: 2,
          payload: {
            kind: "speech_public",
            speakerId: "p_01" as PlayerId,
            content: longBody,
          },
        },
      ],
    });
    render(<MobileVillage villageId={V_ID} user={null} />);
    const body = await screen.findByText(longBody);
    expect(body.className).toContain("mv-row__sub--full-text");
  });

  it("disables voting for a dead player", async () => {
    stubFetch({ state: makeDeadState() });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByLabelText("発言を入力…")).toBeInTheDocument();
    fireEvent.click(screen.getByText("投票・能力"));
    expect(
      screen.getByRole("button", { name: /投票をセットする/ }),
    ).toBeDisabled();
    expect(screen.getByText("投票は利用できません。")).toBeInTheDocument();
  });

  it("hides persona tags during recruiting and playing on mobile", async () => {
    for (const status of ["recruiting", "playing"] as const) {
      const base = makeState();
      const state: TrustedSystemState = {
        ...base,
        status,
        phase: status === "recruiting" ? "recruiting" : "day",
        players: base.players.map((p, i) =>
          i === 0
            ? { ...p, participantKind: "ai_agent" as const, personaId: null }
            : p,
        ),
      };
      stubFetch({ state });
      render(<MobileVillage villageId={V_ID} user={null} />);
      expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText("参加者一覧を開く"));
      expect(screen.getByText(/参加者一覧/)).toBeInTheDocument();
      expect(screen.queryByText(/人格:/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Vanilla（標準）/)).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("excludes wolf mates from night attack targets on mobile", async () => {
    const base = makeState();
    const wolfMateId = "p_02" as PlayerId;
    const state: TrustedSystemState = {
      ...base,
      phase: "night",
      dayNumber: 2,
      you: {
        playerId: REN,
        alive: true,
        role: "werewolf",
        wolfMateIds: [wolfMateId],
      },
      players: base.players.map((p) =>
        p.playerId === REN || p.playerId === wolfMateId
          ? { ...p, role: "werewolf" }
          : p,
      ),
    };
    stubFetch({ state });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("2日目・夜｜霧の村")).toBeInTheDocument();
    fireEvent.click(screen.getByText("投票・能力"));
    fireEvent.click(screen.getByRole("button", { name: "襲撃先を指定先" }));
    expect(
      screen.queryByRole("option", { name: "ボブ" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "アリス" })).toBeInTheDocument();
  });

  it("submits join only once when clicking the join button on mobile", async () => {
    const api = stubFetch({ state: makeRecruitingState() });
    render(
      <MobileVillage
        villageId={V_ID}
        user={makeAuthUser("モバイルユーザー")}
      />,
    );
    expect(
      await screen.findByText("募集中（開始待ち）｜霧の村"),
    ).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "参加する" });
    fireEvent.click(button);
    await waitFor(() => expect(api.postedJoins).toHaveLength(1));
    expect(api.postedJoins).toEqual(["モバイルユーザー"]);
  });

  it("hides speech composer for spectators and omits wolf chip for villagers on mobile", async () => {
    const spectatorBase = makeState();
    stubFetch({
      state: {
        ...spectatorBase,
        you: { playerId: null, alive: null, role: null, wolfMateIds: [] },
      },
    });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
    expect(screen.queryByLabelText("発言を入力…")).not.toBeInTheDocument();
    cleanup();

    stubFetch({ state: makeState() });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByLabelText("発言を入力…")).toBeInTheDocument();
    const composerGroup = screen.getByRole("group", { name: "発言種別" });
    expect(
      within(composerGroup).getByRole("button", { name: "通常発言" }),
    ).toBeInTheDocument();
    expect(
      within(composerGroup).getByRole("button", { name: "独り言" }),
    ).toBeInTheDocument();
    expect(
      within(composerGroup).queryByRole("button", { name: "囁き" }),
    ).not.toBeInTheDocument();
  });

  it("filters log entries by dayNumber via the day-jump search input on mobile", async () => {
    stubFetch();
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("ログを検索"));
    fireEvent.change(screen.getByLabelText("日付でジャンプ"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "ログを開く" }));

    expect(await screen.findByText("1日目のログ（1件）")).toBeInTheDocument();
    expect(screen.getByText(/村が作成されました/)).toBeInTheDocument();
    expect(screen.queryByText("アリス（12:04）")).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("日付フィルターを解除"));
    expect(await screen.findByText("アリス（12:04）")).toBeInTheDocument();
  });

  it("does not extract CO badges from wolf whisper or monologue speeches", async () => {
    const extraEvents: VisibleEvent[] = [
      {
        seq: 7 as EventSeq,
        villageId: V_ID,
        dayNumber: 2,
        phase: "day",
        occurredAt: atTime(12, 11),
        payload: {
          kind: "speech_wolf",
          speakerId: "p_05" as PlayerId,
          content: "占い師COしようかな",
        },
      },
      {
        seq: 8 as EventSeq,
        villageId: V_ID,
        dayNumber: 2,
        phase: "day",
        occurredAt: atTime(12, 12),
        payload: {
          kind: "speech_monologue",
          speakerId: "p_06" as PlayerId,
          content: "霊能者COするべきか",
        },
      },
      {
        seq: 9 as EventSeq,
        villageId: V_ID,
        dayNumber: 2,
        phase: "day",
        occurredAt: atTime(12, 13),
        payload: {
          kind: "speech_public",
          speakerId: "p_08" as PlayerId,
          content: "狩人COします",
        },
      },
    ];
    stubFetch({ state: makeState(), extraEvents });
    render(<MobileVillage villageId={V_ID} user={null} />);
    expect(await screen.findByText("狩人COします")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("参加者一覧を開く"));
    expect(await screen.findByText("生存・狩人CO｜発言 1")).toBeInTheDocument();
    expect(screen.getAllByText("生存・未CO｜発言 1")).toHaveLength(3);
  });
});
