import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { AdminPage } from "./components/AdminPage";
import * as AvatarModule from "./components/Avatar";
import { Avatar } from "./components/Avatar";
import { Header } from "./components/Header";
import { MuseSetupPage } from "./components/MuseSetupPage";
import { TokensPage } from "./components/TokensPage";
import { VillageListPage } from "./components/VillageListPage";
import { VillageRoomPage } from "./components/VillageRoomPage";
import { deriveActionGuide, formatEventClock } from "./format";
import { buildMuseSideChatPrompt, MUSE_PERSONA_PRESETS } from "./muse-prompt";
import type {
  ApiTokenMetadata,
  AuthUser,
  DeviceAuthCodeMetadata,
  EventSeq,
  PersonaId,
  PlayerId,
  TrustedSystemState,
  UserId,
  VillageId,
  VisibleEvent,
} from "./types";
import { ARCHIVE_ADMIN_DISCORD_USER_ID } from "./types";

const V_ID = "v_test_ui_01" as VillageId;
const P1 = "p_01" as PlayerId;
const P2 = "p_02" as PlayerId;
const P3 = "p_03" as PlayerId;

function makeAuthUser(): AuthUser {
  return {
    userId: "u_discord_100",
    discordUserId: "100",
    displayName: "アリス",
    avatarUrl: null,
    role: "player",
    authMethod: "discord_oauth",
  };
}

function makePlayingState(
  overrides: Partial<TrustedSystemState> = {},
): TrustedSystemState {
  return {
    villageId: V_ID,
    status: "playing",
    phase: "day",
    dayNumber: 2,
    phaseEndsAt: "2026-12-06T12:00:00.000Z",
    you: {
      playerId: P1,
      alive: true,
      role: "seer",
      wolfMateIds: [],
    },
    players: [
      {
        playerId: P1,
        displayName: "アリス",
        alive: true,
        role: "seer",
        voted: null,
        acted: null,
        userId: null,
        participantKind: null,
      },
      {
        playerId: P2,
        displayName: "ボブ",
        alive: true,
        role: null,
        voted: null,
        acted: null,
        userId: null,
        participantKind: null,
      },
      {
        playerId: P3,
        displayName: "キャロル",
        alive: true,
        role: null,
        voted: null,
        acted: null,
        userId: null,
        participantKind: null,
      },
    ],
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
      voteDurationMs: 90_000,
      nightDurationMs: 60_000,
      openVote: true,
    },
    dailyHistory: [
      { dayNumber: 1, executedPlayerId: null, victimPlayerIds: [] },
    ],
    privateAbilityHistory: [
      {
        dayNumber: 1,
        kind: "fortune",
        targetPlayerId: P2,
        result: "human",
      },
    ],
    ...overrides,
  };
}

class MockWebSocket {
  static OPEN = 1;
  static latest: MockWebSocket | null = null;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(_url: string) {
    MockWebSocket.latest = this;
    queueMicrotask(() => {
      this.onopen?.();
    });
  }

  close(): void {
    this.readyState = 3;
  }
}

beforeEach(() => {
  MockWebSocket.latest = null;
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
  vi.stubGlobal("WebSocket", MockWebSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("deriveActionGuide", () => {
  it("guides seer on day 2 day phase, vote phase, and night phase", () => {
    const dayGuide = deriveActionGuide(
      makePlayingState({ phase: "day" }),
      true,
    );
    expect(dayGuide.allowedChannels).toEqual(["public", "monologue"]);
    expect(dayGuide.canVote).toBe(false);
    expect(dayGuide.nightActionKind).toBeNull();

    const voteGuide = deriveActionGuide(
      makePlayingState({ phase: "vote" }),
      true,
    );
    expect(voteGuide.canVote).toBe(true);
    expect(voteGuide.urgency).toBe("action");

    const nightGuide = deriveActionGuide(
      makePlayingState({ phase: "night" }),
      true,
    );
    expect(nightGuide.nightActionKind).toBe("fortune");
  });

  it("restricts spectator to read-only public view and dead players to grave channel", () => {
    const spectatorState = makePlayingState({
      you: { playerId: null, alive: null, role: null, wolfMateIds: [] },
      privateAbilityHistory: [],
    });
    const specGuide = deriveActionGuide(spectatorState, false);
    expect(specGuide.urgency).toBe("spectator");
    expect(specGuide.allowedChannels).toEqual([]);
    expect(specGuide.canVote).toBe(false);
    expect(specGuide.nightActionKind).toBeNull();

    const deadState = makePlayingState({
      you: { playerId: P1, alive: false, role: "seer", wolfMateIds: [] },
      players: [
        {
          playerId: P1,
          displayName: "アリス",
          alive: false,
          role: "seer",
          voted: null,
          acted: null,
          userId: null,
          participantKind: null,
        },
      ],
    });
    const deadGuide = deriveActionGuide(deadState, true);
    expect(deadGuide.allowedChannels).toEqual(["grave"]);
    expect(deadGuide.canVote).toBe(false);
    expect(deadGuide.nightActionKind).toBeNull();
  });

  it("allows public speech for participants while recruiting and in epilogue", () => {
    const recruitingGuide = deriveActionGuide(
      makePlayingState({ status: "recruiting", phase: "recruiting" }),
      true,
    );
    expect(recruitingGuide.allowedChannels).toEqual(["public"]);

    const epilogueGuide = deriveActionGuide(
      makePlayingState({
        status: "epilogue",
        phase: "epilogue",
        you: { playerId: P1, alive: false, role: "seer", wolfMateIds: [] },
      }),
      true,
    );
    expect(epilogueGuide.allowedChannels).toEqual(["public"]);
  });

  it("lets an admin start a full recruiting village they have not joined", () => {
    const base = makePlayingState({
      status: "recruiting",
      phase: "recruiting",
      dayNumber: 0,
      phaseEndsAt: null,
      you: { playerId: null, alive: null, role: null, wolfMateIds: [] },
    });
    const fullState: TrustedSystemState = {
      ...base,
      config: {
        ...base.config,
        roleComposition: {
          villager: 2,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
      },
    };

    const adminGuide = deriveActionGuide(fullState, true, true);
    expect(adminGuide.canStart).toBe(true);
    expect(adminGuide.canJoin).toBe(false);

    const userGuide = deriveActionGuide(fullState, true, false);
    expect(userGuide.canStart).toBe(false);
    expect(userGuide.canJoin).toBe(true);

    const notFullAdminGuide = deriveActionGuide(base, true, true);
    expect(notFullAdminGuide.canStart).toBe(false);
  });
});

describe("VillageRoomPage", () => {
  it("hides secret cards/roles in ongoing spectator view and avoids role speculation", async () => {
    const spectatorState = makePlayingState({
      you: { playerId: null, alive: null, role: null, wolfMateIds: [] },
      players: [
        {
          playerId: P1,
          displayName: "アリス",
          alive: true,
          role: null,
          voted: null,
          acted: null,
          userId: null,
          participantKind: null,
        },
        {
          playerId: P2,
          displayName: "ボブ",
          alive: true,
          role: null,
          voted: null,
          acted: null,
          userId: null,
          participantKind: null,
        },
      ],
      privateAbilityHistory: [],
    });
    const publicEvents: VisibleEvent[] = [
      {
        seq: 1 as EventSeq,
        villageId: V_ID,
        occurredAt: "2026-12-06T10:00:00.000Z",
        phase: "day",
        dayNumber: 2,
        payload: {
          kind: "speech_public",
          speakerId: P1,
          content: "公開ログの挨拶です。",
        },
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: spectatorState,
            events: publicEvents,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage villageId={V_ID} user={null} onBackToList={() => {}} />,
    );

    await waitFor(() => {
      expect(screen.getByText("公開ログの挨拶です。")).toBeInTheDocument();
    });
    expect(screen.getByText("観戦中")).toBeInTheDocument();
    expect(screen.queryByLabelText("あなたの情報")).not.toBeInTheDocument();
    // 配役構成（公開情報）は表示されるが、各プレイヤーの役職タグは出さない
    expect(screen.getByLabelText("村の設定")).toBeInTheDocument();
    expect(document.querySelector(".role-tag")).toBeNull();
  });

  it("displays operator system messages in the village log", async () => {
    const state = makePlayingState();
    const systemEvents: VisibleEvent[] = [
      {
        seq: 7 as EventSeq,
        villageId: V_ID,
        occurredAt: "2026-12-06T10:05:00.000Z",
        phase: "day",
        dayNumber: 2,
        payload: {
          kind: "system_message",
          messageId: "broadcast-1",
          title: "ランナー更新のお願い（参加中の方へ）",
          body: "git pull して pnpm install し、ランナーを再起動してください。",
          expiresAt: null,
        },
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 7,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: systemEvents,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage villageId={V_ID} user={null} onBackToList={() => {}} />,
    );

    expect(
      await screen.findByText("ランナー更新のお願い（参加中の方へ）"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/pnpm install し、ランナーを再起動/),
    ).toBeInTheDocument();
    expect(document.querySelector(".log-operator")).not.toBeNull();
  });

  it("lets the creator edit village settings while recruiting on PC", async () => {
    const postedSettings: Record<string, unknown>[] = [];
    const players = Array.from({ length: 6 }, (_, i) => ({
      playerId: `p_0${i + 1}` as PlayerId,
      displayName: `参加者${i + 1}`,
      alive: true,
      role: null,
      voted: null,
      acted: null,
      userId: null,
      participantKind: null,
    }));
    const state = makePlayingState({
      status: "recruiting",
      phase: "recruiting",
      dayNumber: 0,
      phaseEndsAt: null,
      creatorUserId: "u_discord_100" as UserId,
      players,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/settings")) {
          postedSettings.push(
            JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
          );
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    expect(await screen.findByText("村の設定を変更")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("昼（議論）の時間（秒）"), {
      target: { value: "240" },
    });
    fireEvent.click(screen.getByRole("button", { name: "設定を変更する" }));
    await waitFor(() => expect(postedSettings).toHaveLength(1));
    expect(postedSettings[0]).toMatchObject({
      dayDurationMs: 240000,
      openVote: true,
    });
    expect(
      await screen.findByText("村の設定を変更しました。"),
    ).toBeInTheDocument();

    // 現在の参加者（6名）より少ない配役にはできない（合計4名: 下限は満たすが参加者未満）
    fireEvent.change(screen.getByLabelText("村人"), {
      target: { value: "3" },
    });
    fireEvent.change(screen.getByLabelText("占い師"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("狂人"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("狩人"), {
      target: { value: "0" },
    });
    expect(
      await screen.findByText(
        /現在の参加者（6名）より少ない配役には設定できません/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "設定を変更する" }),
    ).toBeDisabled();
  });

  it("does not show the settings editor to non-creators on PC", async () => {
    const state = makePlayingState({
      status: "recruiting",
      phase: "recruiting",
      dayNumber: 0,
      phaseEndsAt: null,
      creatorUserId: "u_discord_999" as UserId,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    expect(await screen.findByLabelText("村の設定")).toBeInTheDocument();
    expect(screen.queryByText("村の設定を変更")).not.toBeInTheDocument();
  });

  it.each([
    ["ai_agent", true],
    ["human", false],
  ] as const)(
    "shows the runner notice while recruiting for participantKind=%s: %s",
    async (kind, shouldShow) => {
      const base = makePlayingState({
        status: "recruiting",
        phase: "recruiting",
        dayNumber: 0,
        phaseEndsAt: null,
      });
      const state: TrustedSystemState = {
        ...base,
        players: base.players.map((p, i) =>
          i === 0 ? { ...p, participantKind: kind } : p,
        ),
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          return new Response(
            JSON.stringify({
              latestSeq: 1,
              hasMoreEvents: false,
              trustedSystemState: state,
              events: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }),
      );

      render(
        <VillageRoomPage
          villageId={V_ID}
          user={makeAuthUser()}
          onBackToList={() => {}}
        />,
      );

      expect(await screen.findByLabelText("村の設定")).toBeInTheDocument();
      const notice = screen.queryByText(/ランナーを起動したまま/);
      if (shouldShow) {
        expect(notice).toBeInTheDocument();
      } else {
        expect(notice).not.toBeInTheDocument();
      }
    },
  );

  it("displays village settings (capacity, phase durations, role composition) on PC room page", async () => {
    const state = makePlayingState();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage villageId={V_ID} user={null} onBackToList={() => {}} />,
    );

    const panel = await screen.findByLabelText("村の設定");
    expect(panel).toBeInTheDocument();
    // 定員8名（村人4・人狼1・狂人1・占い師1・霊能者0・狩人1）
    expect(panel).toHaveTextContent("定員（ダミー枠含む）");
    expect(panel).toHaveTextContent("8名（参加中 3名）");
    expect(panel).toHaveTextContent("昼（議論）の時間");
    expect(panel).toHaveTextContent("5分");
    expect(panel).toHaveTextContent("夜の時間");
    expect(panel).toHaveTextContent("1分");
    expect(panel).toHaveTextContent("投票の時間");
    expect(panel).toHaveTextContent("1分30秒");
    expect(panel).toHaveTextContent("公開投票あり");
    expect(panel).toHaveTextContent("配役構成");
    expect(panel).toHaveTextContent("村人");
    expect(panel).toHaveTextContent("4名");
    expect(panel).toHaveTextContent("霊能者");
    expect(panel).toHaveTextContent("0名");
  });

  it("shows each participant's persona name in the epilogue participants list on PC", async () => {
    const base = makePlayingState();
    const state = {
      ...base,
      status: "epilogue" as const,
      phase: "epilogue" as const,
      players: base.players.map((p, i) =>
        i === 0
          ? {
              ...p,
              personaId: "log-euro-01" as PersonaId,
              participantKind: "ai_agent" as const,
            }
          : i === 1
            ? {
                ...p,
                personaId: "vanilla-standard-01" as PersonaId,
                participantKind: "ai_agent" as const,
              }
            : p,
      ),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: [],
            personaNames: { "log-euro-01": "ゆーろ（実ログ抽出）" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage villageId={V_ID} user={null} onBackToList={() => {}} />,
    );

    expect(
      await screen.findByText("人格: ゆーろ（実ログ抽出）"),
    ).toBeInTheDocument();
    expect(screen.getByText("人格: Vanilla（標準）")).toBeInTheDocument();
  });

  it("hides persona tags during recruiting and playing even for ai_agent participants", async () => {
    for (const status of ["recruiting", "playing"] as const) {
      const base = makePlayingState();
      const state: TrustedSystemState = {
        ...base,
        status,
        phase: status === "recruiting" ? "recruiting" : "day",
        players: base.players.map((p, i) =>
          i === 1
            ? {
                ...p,
                participantKind: "ai_agent" as const,
                personaId: null,
              }
            : p,
        ),
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          return new Response(
            JSON.stringify({
              latestSeq: 1,
              hasMoreEvents: false,
              trustedSystemState: state,
              events: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }),
      );

      render(
        <VillageRoomPage
          villageId={V_ID}
          user={null}
          onBackToList={() => {}}
        />,
      );

      expect(await screen.findByText("AI")).toBeInTheDocument();
      expect(screen.queryByText(/人格:/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Vanilla（標準）/)).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("renders HH:MM <time> timestamps on PC timeline events", async () => {
    const state = makePlayingState();
    const occurredAt = new Date(2026, 11, 6, 14, 5).toISOString();
    const expectedTime = formatEventClock(new Date(occurredAt));
    const events: VisibleEvent[] = [
      {
        seq: 1 as EventSeq,
        villageId: V_ID,
        occurredAt,
        phase: "day",
        dayNumber: 2,
        payload: {
          kind: "speech_public",
          speakerId: P1,
          content: "時刻表示テストです",
        },
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const { container } = render(
      <VillageRoomPage villageId={V_ID} user={null} onBackToList={() => {}} />,
    );

    await screen.findByText("時刻表示テストです");
    const timeEl = container.querySelector("time.log-time");
    expect(timeEl).not.toBeNull();
    expect(timeEl).toHaveAttribute("dateTime", occurredAt);
    expect(timeEl?.textContent).toBe(expectedTime);
  });

  it("recovers Avatar image rendering when avatarUrl changes after an error", () => {
    const { container, rerender } = render(
      <Avatar
        displayName="アリス"
        avatarUrl="https://cdn.example/broken.png"
        participantKind="human"
      />,
    );
    const brokenImg = container.querySelector("img");
    expect(brokenImg).not.toBeNull();
    fireEvent.error(brokenImg as HTMLImageElement);
    expect(container.querySelector("img")).toBeNull();

    rerender(
      <Avatar
        displayName="アリス"
        avatarUrl="https://cdn.example/recovered.png"
        participantKind="human"
      />,
    );
    const recoveredImg = container.querySelector("img");
    expect(recoveredImg).not.toBeNull();
    expect(recoveredImg).toHaveAttribute(
      "src",
      "https://cdn.example/recovered.png",
    );
  });

  it("shows the archive button only to the archive admin and archives on click", async () => {
    const state = makePlayingState();
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        requested.push(`${init?.method ?? "GET"} ${url}`);
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );

    const adminUser: AuthUser = {
      ...makeAuthUser(),
      discordUserId: ARCHIVE_ADMIN_DISCORD_USER_ID,
    };
    render(
      <VillageRoomPage
        villageId={V_ID}
        user={adminUser}
        onBackToList={() => {}}
      />,
    );

    const button = await screen.findByRole("button", { name: "アーカイブ" });
    fireEvent.click(button);
    await waitFor(() => {
      expect(requested.some((r) => r.includes("/archive"))).toBe(true);
    });
  });

  it("hides the archive button from non-admin users", async () => {
    const state = makePlayingState();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    await screen.findByLabelText("村の設定");
    expect(
      screen.queryByRole("button", { name: "アーカイブ" }),
    ).not.toBeInTheDocument();
  });

  it("displays participant role/ability history and prevents IME-confirming Enter from submitting speech", async () => {
    const state = makePlayingState({ phase: "day" });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/speeches")) {
        return new Response(JSON.stringify({ seq: 2 }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          latestSeq: 1,
          hasMoreEvents: false,
          trustedSystemState: state,
          events: [],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("あなたの情報")).toBeInTheDocument();
    });
    expect(
      screen.getByText("ボブ (p_02) → 人間（白）", { exact: false }),
    ).toBeInTheDocument();

    const textarea = screen.getByLabelText(
      "発言内容（Enterで送信・Shift+Enterで改行）",
    );
    fireEvent.change(textarea, { target: { value: "おはようございます" } });

    // IME composition Enter (isComposing: true / keyCode: 229) must NOT submit
    fireEvent.keyDown(textarea, {
      key: "Enter",
      keyCode: 229,
      isComposing: true,
    });
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/speeches")),
    ).toBe(false);

    // Real Enter submits
    fireEvent.keyDown(textarea, {
      key: "Enter",
      keyCode: 13,
      isComposing: false,
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes("/speeches")),
      ).toBe(true);
    });
  });

  it("renders full replay controls after epilogue", async () => {
    const endedState = makePlayingState({
      status: "epilogue",
      phase: "epilogue",
      you: { playerId: null, alive: null, role: null, wolfMateIds: [] },
      players: [
        {
          playerId: P1,
          displayName: "アリス",
          alive: true,
          role: "seer",
          voted: null,
          acted: null,
          userId: null,
          participantKind: "human",
        },
        {
          playerId: P2,
          displayName: "ボブ",
          alive: false,
          role: "werewolf",
          voted: null,
          acted: null,
          userId: null,
          participantKind: "ai_agent",
        },
      ],
    });

    const epilogueEvents: VisibleEvent[] = [
      {
        seq: 1 as EventSeq,
        villageId: V_ID,
        occurredAt: "2026-12-06T10:00:00.000Z",
        phase: "night",
        dayNumber: 1,
        payload: {
          kind: "speech_wolf",
          speakerId: P2,
          content: "人狼同士の秘密会話",
        },
      },
      {
        seq: 2 as EventSeq,
        villageId: V_ID,
        occurredAt: "2026-12-06T10:02:00.000Z",
        phase: "epilogue",
        dayNumber: 2,
        payload: {
          kind: "game_ended",
          winner: "villager",
          reason: "人狼全滅",
          revealedRoles: [
            { playerId: P1, role: "seer", alive: true },
            { playerId: P2, role: "werewolf", alive: false },
          ],
        },
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 2,
            hasMoreEvents: false,
            trustedSystemState: endedState,
            events: epilogueEvents,
          }),
          { status: 200 },
        );
      }),
    );

    render(
      <VillageRoomPage villageId={V_ID} user={null} onBackToList={() => {}} />,
    );

    await waitFor(() => {
      expect(screen.getByText("人狼同士の秘密会話")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("全ログ再生（リプレイ）"));
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    fireEvent.click(screen.getByText("1件進む"));
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
  });
});

describe("TokensPage", () => {
  it("creates and revokes API tokens via native dialog confirmation", async () => {
    let tokensList: ApiTokenMetadata[] = [
      {
        id: "tok_existing",
        tokenPrefix: "molf_tok_old000",
        name: "Old Agent",
        scope: "village:participate",
        defaultPersonaId: null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: "2026-12-06T00:00:00.000Z",
      },
    ];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (
          url === "/api/auth/device-codes" &&
          (!init?.method || init.method === "GET")
        ) {
          return new Response(JSON.stringify({ codes: [] }), {
            status: 200,
          });
        }
        if (url === "/api/tokens" && (!init?.method || init.method === "GET")) {
          return new Response(JSON.stringify({ tokens: tokensList }), {
            status: 200,
          });
        }
        if (url === "/api/tokens" && init?.method === "POST") {
          tokensList = [
            {
              id: "tok_new",
              tokenPrefix: "molf_tok_new111",
              name: "Claude Code",
              scope: "village:participate",
              defaultPersonaId: null,
              lastUsedAt: null,
              revokedAt: null,
              createdAt: "2026-12-06T01:00:00.000Z",
            },
            ...tokensList,
          ];
          return new Response(
            JSON.stringify({
              token: "molf_tok_new111222333444",
              metadata: tokensList[0],
            }),
            { status: 201 },
          );
        }
        if (
          url.includes("/api/tokens/tok_existing") &&
          init?.method === "DELETE"
        ) {
          tokensList = tokensList.map((t) =>
            t.id === "tok_existing"
              ? { ...t, revokedAt: "2026-12-06T02:00:00.000Z" }
              : t,
          );
          return new Response(
            JSON.stringify({
              ok: true,
              tokenId: "tok_existing",
              revokedAt: "2026-12-06T02:00:00.000Z",
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<TokensPage user={makeAuthUser()} />);

    await waitFor(() => {
      expect(screen.getByText("Old Agent")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("トークン名 *"), {
      target: { value: "Claude Code" },
    });
    fireEvent.click(screen.getByRole("button", { name: "トークンを発行" }));

    await waitFor(() => {
      expect(screen.getByText("molf_tok_new111222333444")).toBeInTheDocument();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "控え終わったので閉じる" }),
    );

    const revokeButtons = screen.getAllByRole("button", { name: "失効する" });
    const oldRevokeBtn = revokeButtons[1];
    expect(oldRevokeBtn).toBeDefined();
    if (oldRevokeBtn !== undefined) {
      fireEvent.click(oldRevokeBtn);
    }
    fireEvent.click(screen.getByRole("button", { name: "失効を確定" }));

    await waitFor(() => {
      expect(screen.getByText("失効済み")).toBeInTheDocument();
    });
  });

  it("issues, displays command, and revokes device authorization codes", async () => {
    let deviceCodesList: DeviceAuthCodeMetadata[] = [];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "/api/tokens" && (!init?.method || init.method === "GET")) {
          return new Response(JSON.stringify({ tokens: [] }), { status: 200 });
        }
        if (
          url === "/api/auth/device-codes" &&
          (!init?.method || init.method === "GET")
        ) {
          return new Response(JSON.stringify({ codes: deviceCodesList }), {
            status: 200,
          });
        }
        if (url === "/api/auth/device-codes" && init?.method === "POST") {
          const created: DeviceAuthCodeMetadata = {
            id: "dac_01",
            codeHint: "MOLF-ABCD-****-WXYZ",
            tokenName: "My Runner",
            defaultPersonaId: null,
            expiresAt: "2026-12-06T12:10:00.000Z",
            consumedAt: null,
            revokedAt: null,
            issuedTokenId: null,
            createdAt: "2026-12-06T12:00:00.000Z",
            status: "pending",
          };
          deviceCodesList = [created, ...deviceCodesList];
          return new Response(
            JSON.stringify({
              code: "MOLF-ABCD-1234-WXYZ",
              expiresInSeconds: 600,
              metadata: created,
            }),
            { status: 201 },
          );
        }
        if (
          url === "/api/auth/device-codes/dac_01" &&
          init?.method === "DELETE"
        ) {
          const revokedAt = "2026-12-06T12:02:00.000Z";
          deviceCodesList = deviceCodesList.map((c) =>
            c.id === "dac_01"
              ? { ...c, revokedAt, status: "revoked" as const }
              : c,
          );
          return new Response(
            JSON.stringify({
              ok: true,
              codeId: "dac_01",
              revokedAt,
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<TokensPage user={makeAuthUser()} />);

    await waitFor(() => {
      expect(
        screen.getByText("発行済みの連携コードはまだありません。"),
      ).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("連携名（エージェント名） *"), {
      target: { value: "My Runner" },
    });
    fireEvent.click(screen.getByRole("button", { name: "連携コードを発行" }));

    await waitFor(() => {
      expect(screen.getByText("MOLF-ABCD-1234-WXYZ")).toBeInTheDocument();
    });
    expect(
      screen.getByText(
        /pnpm --filter @molf\/runner init --mcp-url .+ --code MOLF-ABCD-1234-WXYZ/,
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "控え終わったので閉じる" }),
    );

    await waitFor(() => {
      expect(screen.getByText("My Runner")).toBeInTheDocument();
      expect(screen.getByText("MOLF-ABCD-****-WXYZ")).toBeInTheDocument();
      expect(screen.getByText("待機中")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "取り消す" }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([u, init]) =>
            String(u) === "/api/auth/device-codes/dac_01" &&
            init?.method === "DELETE",
        ),
      ).toBe(true);
    });

    await waitFor(() => {
      expect(screen.getByText("取消済み")).toBeInTheDocument();
    });
  });
});

describe("VillageListPage", () => {
  it("defaults to the active filter (recruiting, playing, epilogue)", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(
          JSON.stringify({
            villages: [
              {
                id: "v_active_01",
                title: "朝の村",
                status: "recruiting",
                playerCount: 3,
                maxPlayers: 8,
                createdBy: "u_discord_100",
                r2Prefix: null,
                createdAt: "2026-12-07T00:00:00.000Z",
                archivedAt: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    render(<VillageListPage user={makeAuthUser()} onOpenVillage={vi.fn()} />);
    expect(await screen.findByText("朝の村")).toBeInTheDocument();
    expect(urls).toContain(
      "/api/villages?status=recruiting%2Cplaying%2Cepilogue&limit=50",
    );
    expect(screen.getByRole("tab", { name: "アクティブ" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "すべて" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });
});

describe("UI improvements from playtest feedback", () => {
  it("resets speech channel from monologue back to public when transitioning to day phase", async () => {
    const nightState = makePlayingState({
      phase: "night",
      dayNumber: 1,
    });
    const day2State = makePlayingState({
      phase: "day",
      dayNumber: 2,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: nightState,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText("チャンネル")).toHaveValue("monologue");
    });

    await act(async () => {
      MockWebSocket.latest?.onmessage?.(
        new MessageEvent("message", {
          data: JSON.stringify({
            type: "events",
            events: [],
            latestSeq: 2,
            trustedSystemState: day2State,
          }),
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByLabelText("チャンネル")).toHaveValue("public");
    });
  });

  it("does not open a WebSocket or fetch archive for an abandoned village", async () => {
    const abandonedState = makePlayingState({
      status: "abandoned",
      phase: "recruiting",
      dayNumber: 0,
      phaseEndsAt: null,
    });
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        requested.push(url);
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: abandonedState,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    await screen.findByText("廃村（終了）");
    expect(MockWebSocket.latest).toBeNull();
    expect(requested.some((url) => url.includes("/archive"))).toBe(false);
  });

  it("renders vote_tallied events as an accessible table and formats dailyHistory with displayName + PlayerId", async () => {
    const state = makePlayingState({
      dayNumber: 2,
      dailyHistory: [
        {
          dayNumber: 1,
          executedPlayerId: P2,
          victimPlayerIds: [P3],
        },
      ],
    });
    const events: VisibleEvent[] = [
      {
        seq: 1 as EventSeq,
        villageId: V_ID,
        occurredAt: "2026-12-06T11:00:00.000Z",
        phase: "vote",
        dayNumber: 1,
        payload: {
          kind: "vote_tallied",
          ballots: [
            { voterPlayerId: P1, targetPlayerId: P2 },
            { voterPlayerId: P3, targetPlayerId: P2 },
          ],
          counts: [
            { targetPlayerId: P2, count: 2 },
            { targetPlayerId: P3, count: 0 },
          ],
        },
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: state,
            events,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    const table = await screen.findByRole("table");
    expect(table).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "対象" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "得票数" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "投票者" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("rowheader", { name: "ボブ (p_02)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2票")).toBeInTheDocument();
    expect(
      screen.getByText("アリス (p_01)、キャロル (p_03)"),
    ).toBeInTheDocument();

    expect(
      screen.getByText("Day 1: 処刑 ボブ (p_02) / 犠牲 キャロル (p_03)"),
    ).toBeInTheDocument();
  });

  it("renders Discord and AI avatars cleanly and hides other players' avatars during playing", async () => {
    const authUser: AuthUser = {
      ...makeAuthUser(),
      avatarUrl: "https://cdn.discordapp.com/avatars/100/av.png",
    };

    render(
      <Header
        user={authUser}
        authChecked={true}
        route={{ kind: "list" }}
        authError={null}
        onNavigate={() => {}}
        onLogout={async () => {}}
        onDismissAuthError={() => {}}
      />,
    );
    const headerImg = document.querySelector("header img.avatar-img");
    expect(headerImg).toHaveAttribute(
      "src",
      "https://cdn.discordapp.com/avatars/100/av.png",
    );

    cleanup();

    const playingState = makePlayingState({
      status: "playing",
      phase: "day",
      dayNumber: 2,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 1,
            hasMoreEvents: false,
            trustedSystemState: playingState,
            userAvatars: {},
            events: [
              {
                seq: 1 as EventSeq,
                villageId: V_ID,
                occurredAt: "2026-12-06T10:00:00.000Z",
                phase: "day",
                dayNumber: 2,
                payload: {
                  kind: "speech_public",
                  speakerId: P2,
                  content: "進行中のテスト発言です。",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={authUser}
        onBackToList={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("進行中のテスト発言です。")).toBeInTheDocument();
    });
    expect(
      document.querySelector(
        'img[src="https://cdn.discordapp.com/avatars/200/bob.png"]',
      ),
    ).toBeNull();
    expect(document.querySelector(".avatar-ai")).toBeNull();

    cleanup();

    const epilogueState = makePlayingState({
      status: "epilogue",
      phase: "epilogue",
      dayNumber: 2,
      players: [
        {
          playerId: P1,
          displayName: "アリス",
          alive: true,
          role: "seer",
          voted: null,
          acted: null,
          userId: "u_discord_100" as UserId,
          participantKind: "human",
        },
        {
          playerId: P2,
          displayName: "ボブ",
          alive: false,
          role: "villager",
          voted: null,
          acted: null,
          userId: "u_discord_200" as UserId,
          participantKind: "human",
        },
        {
          playerId: P3,
          displayName: "キャロル",
          alive: true,
          role: "werewolf",
          voted: null,
          acted: null,
          userId: "u_bot_300" as UserId,
          participantKind: "ai_agent",
        },
      ],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            latestSeq: 2,
            hasMoreEvents: false,
            trustedSystemState: epilogueState,
            userAvatars: {
              u_discord_100: "https://cdn.discordapp.com/avatars/100/av.png",
              u_discord_200: "https://cdn.discordapp.com/avatars/200/bob.png",
            },
            events: [
              {
                seq: 2 as EventSeq,
                villageId: V_ID,
                occurredAt: "2026-12-06T12:00:00.000Z",
                phase: "epilogue",
                dayNumber: 2,
                payload: {
                  kind: "speech_public",
                  speakerId: P3,
                  content: "エピローグの感想戦です。",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={authUser}
        onBackToList={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("エピローグの感想戦です。")).toBeInTheDocument();
    });
    expect(
      document.querySelector(
        'img[src="https://cdn.discordapp.com/avatars/200/bob.png"]',
      ),
    ).toBeInTheDocument();
    expect(document.querySelector(".avatar-ai")).toBeInTheDocument();
  });

  it("buildMuseSideChatPrompt embeds persona target, device code, village selection, and token safety guardrail", () => {
    expect(MUSE_PERSONA_PRESETS).toHaveLength(11);
    expect(MUSE_PERSONA_PRESETS.map((p) => p.id)).toContain("huma");
    expect(MUSE_PERSONA_PRESETS.map((p) => p.id)).toContain("mitsuhashi");
    expect(MUSE_PERSONA_PRESETS.map((p) => p.id)).toContain("yuu");
    expect(MUSE_PERSONA_PRESETS.map((p) => p.id)).toContain("ann");

    const annPrompt = buildMuseSideChatPrompt({
      presetId: "ann",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "MOLF-ABCD-EFGH-JKLM",
      villageId: "v_recruiting_99",
      villageName: "テスト募集村",
      agentDisplayName: "annAI",
    });
    expect(annPrompt).toContain("docs/reports/ann-persona.json");
    expect(annPrompt).toContain("log-ann-01");
    expect(annPrompt).toContain("annAI");

    const geminiPrompt = buildMuseSideChatPrompt({
      presetId: "gemini",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "MOLF-ABCD-EFGH-JKLM",
      villageId: "v_recruiting_99",
      villageName: "テスト募集村",
      agentDisplayName: "geminiAI",
    });
    expect(geminiPrompt).toContain("docs/reports/gemini-persona.json");
    expect(geminiPrompt).toContain("log-gemini-01");
    expect(geminiPrompt).toContain("geminiAI");

    const aicePrompt = buildMuseSideChatPrompt({
      presetId: "aice",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "MOLF-ABCD-EFGH-JKLM",
      villageId: "v_recruiting_99",
      villageName: "テスト募集村",
      agentDisplayName: "AICEAI",
    });
    expect(aicePrompt).toContain("docs/reports/aice-persona.json");
    expect(aicePrompt).toContain("log-aice-01");
    expect(aicePrompt).toContain("AICEAI");

    const dollPrompt = buildMuseSideChatPrompt({
      presetId: "00doll",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "MOLF-ABCD-EFGH-JKLM",
      villageId: "v_recruiting_99",
      villageName: "テスト募集村",
      agentDisplayName: "00dollAI",
    });
    expect(dollPrompt).toContain("docs/reports/00doll-persona.json");
    expect(dollPrompt).toContain("log-00doll-01");
    expect(dollPrompt).toContain("00dollAI");

    const gimletPrompt = buildMuseSideChatPrompt({
      presetId: "gimlet",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "MOLF-ABCD-EFGH-JKLM",
      villageId: "v_recruiting_99",
      villageName: "テスト募集村",
      agentDisplayName: "牛男爵AI",
    });
    expect(gimletPrompt).toContain("docs/reports/gimlet-persona.json");
    expect(gimletPrompt).toContain("log-gimlet-01");
    expect(gimletPrompt).toContain("MOLF-ABCD-EFGH-JKLM");
    expect(gimletPrompt).toContain("v_recruiting_99");
    expect(gimletPrompt).toContain("牛男爵AI");
    expect(gimletPrompt).toContain("molf_tok_...");
    // 簡易自動プレイではなくMuse自身がツールで直接プレイする手順にする
    expect(gimletPrompt).toContain("`join_village`");
    expect(gimletPrompt).toContain("`wait_for_events`");
    expect(gimletPrompt).toContain("`cast_vote`");
    expect(gimletPrompt).toContain("`submit_night_action`");
    expect(gimletPrompt).toContain("自動ドライバの簡易プレイ");

    const chatPrompt = buildMuseSideChatPrompt({
      presetId: "chat",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "",
      villageId: "",
      agentDisplayName: "マイ人狼AI",
    });
    expect(chatPrompt).toContain("build_persona");
    expect(chatPrompt).toContain("list_villages");
    expect(chatPrompt).toContain("`join_village`");
    expect(chatPrompt).toContain("保存したペルソナのIDを指定して");

    // 表示名が空欄のときは Muse が自分で愛称を決めて名乗る（ペルソナ名で固定しない）
    const selfNamePrompt = buildMuseSideChatPrompt({
      presetId: "gimlet",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "MOLF-ABCD-EFGH-JKLM",
      villageId: "v_recruiting_99",
      villageName: "テスト募集村",
      agentDisplayName: "",
    });
    expect(selfNamePrompt).toContain("表示名はあなた自身で決めた愛称を使い");
    expect(selfNamePrompt).toContain("最初の発言で名乗ってください");
    expect(selfNamePrompt).not.toContain("表示名「牛男爵AI」");

    // 表示名が初期値のままのときも Muse が自分で愛称を決める
    const defaultNamePrompt = buildMuseSideChatPrompt({
      presetId: "euro",
      mcpUrl: "https://molf-mcp.euros21st.workers.dev/mcp",
      deviceCode: "",
      villageId: "",
      agentDisplayName: "あなたのMuseの愛称",
    });
    expect(defaultNamePrompt).toContain("表示名はあなた自身で決めた愛称を使い");
    expect(defaultNamePrompt).not.toContain("表示名「ゆーろAI」");
    expect(defaultNamePrompt).not.toContain("表示名「あなたのMuseの愛称」");
  });

  it("MuseSetupPage switches persona, issues device code, and copies prompt with accessible status outside the button", async () => {
    const authUser = makeAuthUser();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/villages?status=recruiting&limit=50") {
          return new Response(
            JSON.stringify({
              villages: [
                {
                  id: "v_muse_01",
                  title: "初心者の森",
                  status: "recruiting",
                  playerCount: 2,
                  maxPlayers: 8,
                  createdBy: "u_discord_100",
                  r2Prefix: null,
                  createdAt: "2026-12-07T00:00:00.000Z",
                  archivedAt: null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url === "/api/auth/device-codes" && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              code: "MOLF-TEST-1234-5678",
              expiresInSeconds: 600,
              metadata: {
                id: "dc_muse_01",
                codeHint: "MOLF-TEST-...",
                tokenName: "Muse",
                defaultPersonaId: null,
                expiresAt: "2026-12-07T10:30:00.000Z",
                consumedAt: null,
                revokedAt: null,
                issuedTokenId: null,
                createdAt: "2026-12-07T10:20:00.000Z",
                status: "pending",
              },
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    render(<MuseSetupPage user={authUser} />);

    await waitFor(() => {
      expect(
        screen.getByRole("option", { name: /初心者の森/ }),
      ).toBeInTheDocument();
    });

    const chatRadio = screen.getByRole("radio", {
      name: /オリジナル人格を作る/,
    });
    expect(chatRadio).toBeChecked();
    expect(screen.getAllByRole("radio")[0]).toBe(chatRadio);
    expect(screen.getByLabelText("村で表示する AI の名前")).toHaveValue("");
    expect(screen.getByLabelText("村で表示する AI の名前")).toHaveAttribute(
      "placeholder",
      "デフォルト: あなたのMuseの愛称",
    );
    const villageSelect = screen.getByLabelText("参加させたい村（募集中）");
    expect(villageSelect).toHaveValue("");
    const promptEl = document.querySelector(".muse-prompt-pre code");
    expect(promptEl).toHaveTextContent("build_persona");
    expect(promptEl).toHaveTextContent("list_villages");

    // 対局後の切断方法（無効化・トークン取り消し・停止時の参加状態）の説明がある
    expect(screen.getByText("対局後の切断方法")).toBeInTheDocument();
    expect(
      screen.getByText(/pnpm --filter @molf\/runner uninstall/),
    ).toBeInTheDocument();
    expect(document.body.textContent).toContain(
      "取り消し」ボタンで無効化できます",
    );
    expect(
      screen.getByText(
        /取り消されません。参加はサーバー側の村の名簿に残ります/,
      ),
    ).toBeInTheDocument();

    // ペルソナはカテゴリ別アコーディオンで、初期表示は基本カテゴリだけ開く
    expect(
      screen.queryByRole("radio", { name: /牛男爵/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /テンポ・ツッコミ/ }));
    const gimletRadio = screen.getByRole("radio", { name: /牛男爵/ });
    fireEvent.click(gimletRadio);
    expect(screen.getByText(/選択中：牛男爵/)).toBeInTheDocument();
    // ペルソナを選んでも表示名は空のまま変化しない
    expect(screen.getByLabelText("村で表示する AI の名前")).toHaveValue("");
    fireEvent.change(villageSelect, { target: { value: "v_muse_01" } });

    const issueBtn = screen.getByRole("button", {
      name: /10分限定の連携コードを発行/,
    });
    fireEvent.click(issueBtn);

    await waitFor(() => {
      expect(document.querySelector(".muse-code-expiry")).toHaveTextContent(
        "MOLF-TEST-1234-5678",
      );
    });

    const copyBtn = screen.getByRole("button", {
      name: "プロンプトをコピー",
    });
    expect(copyBtn).toHaveAttribute("command", "--copy");
    await act(async () => {
      fireEvent.click(copyBtn);
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedPrompt = (writeText.mock.calls[0] as unknown[])[0];
    expect(String(copiedPrompt)).toContain("docs/reports/gimlet-persona.json");
    expect(String(copiedPrompt)).toContain(
      "表示名はあなた自身で決めた愛称を使い",
    );
    expect(String(copiedPrompt)).not.toContain("表示名「牛男爵AI」");
    expect(String(copiedPrompt)).toContain("MOLF-TEST-1234-5678");
    expect(String(copiedPrompt)).toContain("v_muse_01");

    expect(copyBtn).toBeEnabled();
    const statusRegion = screen.getByRole("status");
    expect(statusRegion).toHaveTextContent(/コピーしました/);
    expect(copyBtn).not.toContainElement(statusRegion);
  });

  it("Header renders Museかんたん導入 link when logged out and navigates to muse route", () => {
    const onNavigate = vi.fn();
    render(
      <Header
        user={null}
        authChecked={true}
        route={{ kind: "list" }}
        authError={null}
        onNavigate={onNavigate}
        onLogout={async () => {}}
        onDismissAuthError={() => {}}
      />,
    );

    const museLink = screen.getByRole("link", { name: "Museかんたん導入" });
    fireEvent.click(museLink);
    expect(onNavigate).toHaveBeenCalledWith({ kind: "muse" });
  });

  it("Header renders OFUSE external link in main navigation regardless of auth state", () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <Header
        user={null}
        authChecked={true}
        route={{ kind: "list" }}
        authError={null}
        onNavigate={onNavigate}
        onLogout={async () => {}}
        onDismissAuthError={() => {}}
      />,
    );

    const assertOfuseLink = () => {
      const nav = screen.getByRole("navigation", {
        name: "メインナビゲーション",
      });
      const ofuseLink = within(nav).getByRole("link", { name: "OFUSE" });
      expect(ofuseLink).toHaveAttribute("href", "https://ofuse.me/euro");
      expect(ofuseLink).toHaveAttribute("target", "_blank");
      expect(ofuseLink).toHaveAttribute("rel", "noopener noreferrer");
      fireEvent.click(ofuseLink);
      expect(onNavigate).not.toHaveBeenCalled();
    };

    assertOfuseLink();

    rerender(
      <Header
        user={makeAuthUser()}
        authChecked={true}
        route={{ kind: "list" }}
        authError={null}
        onNavigate={onNavigate}
        onLogout={async () => {}}
        onDismissAuthError={() => {}}
      />,
    );

    assertOfuseLink();
  });

  it("collapses account actions behind the header avatar button", () => {
    const onNavigate = vi.fn();
    render(
      <Header
        user={makeAuthUser()}
        authChecked={true}
        route={{ kind: "list" }}
        authError={null}
        onNavigate={onNavigate}
        onLogout={async () => {}}
        onDismissAuthError={() => {}}
      />,
    );

    expect(screen.getByRole("link", { name: "村一覧" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Museかんたん導入" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "APIトークン管理" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "ログアウト" }),
    ).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "アカウントメニュー" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("アリス")).toBeInTheDocument();
    expect(screen.getByText("Discord #100")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "APIトークン管理" }));
    expect(onNavigate).toHaveBeenCalledWith({ kind: "tokens" });
    expect(
      screen.queryByRole("button", { name: "ログアウト" }),
    ).not.toBeInTheDocument();
  });

  it("closes the header account popover on Escape and outside click, and logs out from it", () => {
    const onLogout = vi.fn(async () => {});
    render(
      <Header
        user={makeAuthUser()}
        authChecked={true}
        route={{ kind: "list" }}
        authError={null}
        onNavigate={() => {}}
        onLogout={onLogout}
        onDismissAuthError={() => {}}
      />,
    );
    const toggle = screen.getByRole("button", { name: "アカウントメニュー" });

    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "ログアウト" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("button", { name: "ログアウト" }),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "ログアウト" }),
    ).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(
      screen.queryByRole("button", { name: "ログアウト" }),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});

describe("AdminPage", () => {
  const adminUser: AuthUser = {
    ...makeAuthUser(),
    discordUserId: ARCHIVE_ADMIN_DISCORD_USER_ID,
  };

  it("blocks non-admin users", () => {
    render(<AdminPage user={makeAuthUser()} />);
    expect(
      screen.getByText("管理者だけがアクセスできます。"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("タイトル")).not.toBeInTheDocument();
  });

  it("previews recipients and broadcasts after two-step confirmation", async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requested.push(`${init?.method ?? "GET"} ${url}`);
        const jsonResponse = (body: unknown): Response =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        if (url.includes("/admin/system-messages/preview")) {
          return jsonResponse({
            scope: "all",
            villageId: null,
            title: "お知らせ",
            expiresAt: null,
            recipientCount: 2,
            recipients: [
              {
                villageId: "v_a",
                title: "村A",
                status: "recruiting",
                deliverable: true,
              },
              {
                villageId: "v_b",
                title: "村B",
                status: "playing",
                deliverable: true,
              },
            ],
          });
        }
        if (
          url.includes("/admin/system-messages") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return jsonResponse({ broadcasts: [] });
        }
        if (url.includes("/admin/system-messages")) {
          return jsonResponse({
            ok: true,
            broadcastId: "b_1",
            scope: "all",
            villageId: null,
            createdAt: "2026-12-10T00:00:00.000Z",
            deliveredCount: 2,
            failedCount: 0,
            skippedCount: 0,
            deliveries: [],
          });
        }
        if (url.includes("/villages")) {
          return jsonResponse({ villages: [] });
        }
        return jsonResponse({});
      }),
    );

    render(<AdminPage user={adminUser} />);

    fireEvent.change(screen.getByLabelText("タイトル"), {
      target: { value: "お知らせ" },
    });
    fireEvent.change(screen.getByLabelText("本文"), {
      target: { value: "本文です" },
    });
    fireEvent.click(screen.getByRole("button", { name: "プレビュー" }));

    expect(await screen.findByText(/配信先: 2 村/)).toBeInTheDocument();
    expect(screen.getByText(/村A/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "配信する" }));
    expect(
      await screen.findByRole("button", { name: "本当に配信する" }),
    ).toBeInTheDocument();
    expect(requested.some((r) => r.includes("preview"))).toBe(true);
    expect(
      requested.filter(
        (r) => r.startsWith("POST") && r.endsWith("/admin/system-messages"),
      ),
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "本当に配信する" }));
    expect(
      await screen.findByText(/配信しました。成功 2 村/),
    ).toBeInTheDocument();
    expect(
      requested.some(
        (r) => r.startsWith("POST") && r.endsWith("/admin/system-messages"),
      ),
    ).toBe(true);
  });

  it("fills the runner-update preset", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(JSON.stringify({ broadcasts: [], villages: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    render(<AdminPage user={adminUser} />);
    fireEvent.click(
      screen.getByRole("button", { name: "ランナー更新のお願いを入力" }),
    );
    expect((screen.getByLabelText("タイトル") as HTMLInputElement).value).toBe(
      "ランナー更新のお願い（参加中のMuseへ）",
    );
    expect(
      (screen.getByLabelText("本文") as HTMLTextAreaElement).value,
    ).toContain("git pull");
  });
});

describe("App village route key", () => {
  it("remounts VillageRoomPage when navigating between two villageIds on PC", async () => {
    window.history.replaceState(null, "", "/villages/v_room_a");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/me") {
          return new Response(JSON.stringify({ user: makeAuthUser() }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/villages/v_room_a/snapshot")) {
          return new Response(
            JSON.stringify({
              latestSeq: 1,
              hasMoreEvents: false,
              trustedSystemState: makePlayingState({
                villageId: "v_room_a" as VillageId,
              }),
              events: [
                {
                  seq: 1 as EventSeq,
                  villageId: "v_room_a" as VillageId,
                  occurredAt: "2026-12-06T10:00:00.000Z",
                  phase: "day",
                  dayNumber: 2,
                  payload: {
                    kind: "speech_public",
                    speakerId: P1,
                    content: "村Aの挨拶",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/villages/v_room_b/snapshot")) {
          return new Response(
            JSON.stringify({
              latestSeq: 1,
              hasMoreEvents: false,
              trustedSystemState: makePlayingState({
                villageId: "v_room_b" as VillageId,
              }),
              events: [
                {
                  seq: 1 as EventSeq,
                  villageId: "v_room_b" as VillageId,
                  occurredAt: "2026-12-06T10:00:00.000Z",
                  phase: "day",
                  dayNumber: 2,
                  payload: {
                    kind: "speech_public",
                    speakerId: P1,
                    content: "村Bの挨拶",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    render(<App />);
    expect(await screen.findByText("村Aの挨拶")).toBeInTheDocument();
    const inputA = await screen.findByPlaceholderText(
      "発言を入力してください...",
    );
    fireEvent.change(inputA, { target: { value: "村Aの下書き" } });
    expect(inputA).toHaveValue("村Aの下書き");

    await act(async () => {
      window.history.pushState(null, "", "/villages/v_room_b");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(await screen.findByText("村Bの挨拶")).toBeInTheDocument();
    expect(
      await screen.findByPlaceholderText("発言を入力してください..."),
    ).toHaveValue("");
  });
});

describe("Wave 2 UI stream & AdminPage safety", () => {
  it("loads archived villages with 1 snapshot + 1 archive without /events pagination", async () => {
    const archivedState = makePlayingState({
      status: "archived",
      phase: "epilogue",
      phaseEndsAt: null,
    });
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        if (url.includes("/archive")) {
          return new Response(
            JSON.stringify({
              summary: {
                villageId: V_ID,
                status: "archived",
                winner: "villager",
                winReason: "決着",
                players: [],
              },
              events: [
                {
                  seq: 1 as EventSeq,
                  villageId: V_ID,
                  occurredAt: "2026-12-06T10:00:00.000Z",
                  phase: "day",
                  dayNumber: 1,
                  payload: {
                    kind: "speech_public",
                    speakerId: P1,
                    content: "アーカイブ済み発言",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            latestSeq: 600,
            hasMoreEvents: true,
            nextAfterSeq: 500,
            trustedSystemState: archivedState,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    expect(await screen.findByText("アーカイブ済み発言")).toBeInTheDocument();
    expect(requested.some((u) => u.includes("/events?"))).toBe(false);
    expect(requested.filter((u) => u.includes("/archive"))).toHaveLength(1);
    expect(MockWebSocket.latest).toBeNull();
  });

  it("deduplicates archive refreshes when WS sends events(archived) followed by archived", async () => {
    const playingState = makePlayingState();
    const archivedState = makePlayingState({
      status: "archived",
      phase: "epilogue",
      phaseEndsAt: null,
    });
    const requested: string[] = [];
    let currentStatus: "playing" | "archived" = "playing";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        if (url.includes("/archive")) {
          return new Response(
            JSON.stringify({
              summary: {
                villageId: V_ID,
                status: "archived",
                winner: "villager",
                winReason: "決着",
                players: [],
              },
              events: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            latestSeq: 2,
            hasMoreEvents: false,
            trustedSystemState:
              currentStatus === "archived" ? archivedState : playingState,
            events: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );
    await screen.findByText(/Day 2.*昼フェーズ/);

    const ws = MockWebSocket.latest;
    expect(ws).not.toBeNull();
    currentStatus = "archived";

    await act(async () => {
      ws?.onmessage?.({
        data: JSON.stringify({
          type: "events",
          events: [],
          latestSeq: 2,
          trustedSystemState: archivedState,
        }),
      } as MessageEvent);
      ws?.onmessage?.({
        data: JSON.stringify({
          type: "archived",
          villageId: V_ID,
          archivedAt: "2026-12-06T11:00:00.000Z",
        }),
      } as MessageEvent);
    });

    await waitFor(() => {
      expect(requested.filter((u) => u.includes("/archive"))).toHaveLength(1);
    });
  });

  it("AdminPage safely handles invalid expiry date string during render", async () => {
    const adminUser: AuthUser = {
      ...makeAuthUser(),
      discordUserId: ARCHIVE_ADMIN_DISCORD_USER_ID,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ broadcasts: [], villages: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    render(<AdminPage user={adminUser} />);
    const expiryInput = await screen.findByLabelText("有効期限（任意）");
    expect(() => {
      fireEvent.change(expiryInput, { target: { value: "not-a-date" } });
    }).not.toThrow();
  });

  it("allows clearing joinName input without forcing reset to user.displayName", async () => {
    const recruitingState: TrustedSystemState = {
      ...makePlayingState(),
      status: "recruiting",
      phase: "recruiting",
      dayNumber: 0,
      you: {
        playerId: null,
        alive: null,
        role: null,
        wolfMateIds: [],
      },
      players: [],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              latestSeq: 1,
              hasMoreEvents: false,
              trustedSystemState: recruitingState,
              events: [],
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          ),
      ),
    );

    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    const joinInput = await screen.findByLabelText(/村内での表示名/);
    expect(joinInput).toHaveValue("アリス");

    fireEvent.change(joinInput, { target: { value: "" } });
    expect(joinInput).toHaveValue("");
  });

  it("does not re-render VillageTimeline items while typing in SpeechComposer", async () => {
    const playingState = makePlayingState();
    const events: VisibleEvent[] = [
      {
        seq: 1 as EventSeq,
        villageId: V_ID,
        dayNumber: 2,
        phase: "day",
        occurredAt: "2026-12-06T10:00:00.000Z",
        payload: {
          kind: "speech_public",
          speakerId: P2,
          content: "おはようございます。",
        },
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              latestSeq: 1,
              hasMoreEvents: false,
              trustedSystemState: playingState,
              events,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          ),
      ),
    );

    const avatarSpy = vi.spyOn(AvatarModule, "Avatar");
    render(
      <VillageRoomPage
        villageId={V_ID}
        user={makeAuthUser()}
        onBackToList={() => {}}
      />,
    );

    const speechBox = await screen.findByLabelText(/発言内容/);
    await screen.findByText("おはようございます。");
    const callsBeforeTyping = avatarSpy.mock.calls.length;

    fireEvent.change(speechBox, { target: { value: "あ" } });
    fireEvent.change(speechBox, { target: { value: "あい" } });
    fireEvent.change(speechBox, { target: { value: "あいう" } });

    expect(speechBox).toHaveValue("あいう");
    expect(screen.getByText("3 / 300 文字")).toBeInTheDocument();
    expect(avatarSpy).toHaveBeenCalledTimes(callsBeforeTyping);
  });
});
