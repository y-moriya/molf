import { useMemo, useState } from "react";
import {
  AppBar,
  ChipGroup,
  Icon,
  ListRow,
  type MobileScreen,
  NavBar,
  playerLeading,
} from "../MobilePrimitives";
import type { MobileUiMode, MvParticipant, ParticipantFilter } from "../types";

export interface MobileParticipantsScreenProps {
  readonly participants: readonly MvParticipant[];
  readonly aliveCount: number;
  readonly deadCount: number;
  readonly coCount: number;
  readonly mode: MobileUiMode;
  readonly onOpenMenu: () => void;
  readonly onNavigate: (screen: MobileScreen) => void;
  readonly onSelectSpeaker: (speakerId: string) => void;
}

export function MobileParticipantsScreen(props: MobileParticipantsScreenProps) {
  const {
    participants,
    aliveCount,
    deadCount,
    coCount,
    mode,
    onOpenMenu,
    onNavigate,
    onSelectSpeaker,
  } = props;

  const [participantFilter, setParticipantFilter] =
    useState<ParticipantFilter>("all");
  const [participantSearch, setParticipantSearch] = useState("");
  const [showParticipantSearch, setShowParticipantSearch] = useState(false);

  const filteredParticipants = useMemo(
    () =>
      participants.filter((p) => {
        if (
          participantSearch.trim().length > 0 &&
          !p.name.includes(participantSearch.trim())
        )
          return false;
        if (participantFilter === "alive") return p.alive;
        if (participantFilter === "dead") return !p.alive;
        if (participantFilter === "co") return p.co !== null;
        return true;
      }),
    [participants, participantSearch, participantFilter],
  );

  return (
    <>
      <AppBar
        title={`参加者一覧（生存 ${aliveCount}/${participants.length}）`}
        leftLabel="村メニューを開く"
        onLeft={onOpenMenu}
        rightIcon="search"
        rightLabel="参加者を検索"
        onRight={() => setShowParticipantSearch((v) => !v)}
      />
      <div className="mv-fixed-top">
        <ChipGroup
          label="参加者フィルター"
          value={participantFilter}
          onChange={setParticipantFilter}
          options={[
            { value: "all", label: `全員 ${participants.length}` },
            { value: "alive", label: `生存 ${aliveCount}` },
            { value: "dead", label: `死亡 ${deadCount}` },
            { value: "co", label: `COあり ${coCount}` },
          ]}
        />
        {showParticipantSearch && (
          <div className="mv-searchbar">
            <div className="mv-field mv-field--no-float">
              <span className="mv-field__icon">
                <Icon name="search" />
              </span>
              <input
                className="mv-field__input"
                type="text"
                value={participantSearch}
                placeholder="名前で検索…"
                aria-label="参加者名で検索"
                onChange={(e) => setParticipantSearch(e.target.value)}
              />
            </div>
          </div>
        )}
      </div>
      <div className="mv-body">
        {participants.length === 0 ? (
          <div className="mv-empty">
            <Icon name="group" />
            <span>参加者情報を読み込んでいます。</span>
          </div>
        ) : filteredParticipants.length === 0 ? (
          <div className="mv-empty">
            <Icon name="person_search" />
            <span>該当する参加者がいません。</span>
          </div>
        ) : (
          <ul className="mv-list">
            {filteredParticipants.map((p) => (
              <li key={p.id}>
                <ListRow
                  icon={p.icon}
                  leading={playerLeading({
                    displayName: p.name,
                    avatarUrl: p.avatarUrl,
                    participantKind: p.participantKind,
                  })}
                  iconMuted={!p.alive}
                  dead={!p.alive}
                  title={p.isSelf ? `${p.name}（あなた）` : p.name}
                  sub={p.sub}
                  trailing={!p.isSelf && p.alive ? "chevron" : "none"}
                  onClick={() => onSelectSpeaker(p.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <NavBar
        current="participants"
        onNavigate={onNavigate}
        voteDisabled={mode === "recruiting"}
      />
    </>
  );
}
