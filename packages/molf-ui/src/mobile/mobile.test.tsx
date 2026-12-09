import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MobileVillage } from "./MobileVillage";

function renderDemo() {
  return render(<MobileVillage villageId={null} user={null} />);
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({ mvScreen: "log" }, "");
});
afterEach(() => {
  cleanup();
});

describe("MobileVillage (demo village)", () => {
  it("renders the day-2 log screen with countdown, filters and composer", () => {
    renderDemo();
    expect(screen.getByText("2日目・昼｜霧の村")).toBeInTheDocument();
    expect(screen.getByText(/昼の議論 残り 08:42/)).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "フェーズ残り時間" }),
    ).toHaveAttribute("aria-valuenow", "68");
    expect(screen.getByText("システム｜2日目の朝")).toBeInTheDocument();
    expect(
      screen.getByText("昨晩の犠牲者は「シロウ」でした。残り8名。"),
    ).toBeInTheDocument();
    expect(screen.getByText("アリス（12:04）")).toBeInTheDocument();
    expect(
      screen.getByText("占い師COします。昨晩ボブさんを占って白でした。"),
    ).toBeInTheDocument();
    expect(screen.getByText("レン・独り言（12:10）")).toBeInTheDocument();
    expect(screen.getByLabelText("発言を入力…")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "発言を送信" }),
    ).toBeInTheDocument();
  });

  it("filters the log to monologues and sends a speech by kind", async () => {
    renderDemo();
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
    expect(screen.getByText(/発言を送信しました/)).toBeInTheDocument();
  });

  it("navigates to participants and opens the speaker extraction log", async () => {
    renderDemo();
    fireEvent.click(screen.getByLabelText("参加者一覧を開く"));
    expect(screen.getByText("参加者一覧（生存 8/9）")).toBeInTheDocument();
    expect(screen.getByText("レン（あなた）")).toBeInTheDocument();
    expect(screen.getByText("死亡（2日目襲撃）｜発言 4")).toBeInTheDocument();

    fireEvent.click(screen.getByText("アリス"));
    await waitFor(() => {
      expect(screen.getByText(/アリスの発言抽出/)).toBeInTheDocument();
    });
    expect(screen.getByText("アリス（12:04）")).toBeInTheDocument();
    expect(screen.queryByText("ボブ（12:06）")).not.toBeInTheDocument();
  });

  it("sets a vote through the dropdown and shows a completion snackbar", async () => {
    renderDemo();
    fireEvent.click(screen.getByText("投票・能力"));
    expect(screen.getByText(/投票締切まで 08:4/)).toBeInTheDocument();
    expect(
      screen.getByText("村人陣営：すべての人狼を処刑すると勝利"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "処刑投票の対象" }));
    fireEvent.click(screen.getByRole("option", { name: /ボブ/ }));
    fireEvent.click(screen.getByRole("button", { name: /投票をセットする/ }));
    expect(
      await screen.findByText("投票をセットしました：ボブ"),
    ).toBeInTheDocument();
  });

  it("quotes a memo into the chat composer and returns to the log", async () => {
    renderDemo();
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

  it("opens the village menu from the hamburger and returns with back", async () => {
    renderDemo();
    fireEvent.click(screen.getByLabelText("村メニューを開く"));
    expect(screen.getByText("村メニュー")).toBeInTheDocument();
    expect(screen.getByText("霧の村（No.1042）")).toBeInTheDocument();
    expect(
      screen.getByText(
        "9人村・標準配役（狼2 占1 霊1 狩1 狂1 村3）｜更新 23:00",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", {
        name: "ダークモード（システム設定に従う）",
      }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("switch", { name: "更新通知を受け取る" }),
    ).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByLabelText("前の画面に戻る"));
    await waitFor(() => {
      expect(screen.getByText("2日目・昼｜霧の村")).toBeInTheDocument();
    });
  });
});
