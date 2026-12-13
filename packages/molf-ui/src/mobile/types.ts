import type { ParticipantKind, SpeechChannel } from "../types";

export type Transition = "slide-in" | "slide-back" | "fade" | "none";
export type LogFilter = "all" | "alive" | "monologue" | "system";
export type ParticipantFilter = "all" | "alive" | "dead" | "co";
export type DialogKind = "rules" | "search" | "roles" | "history" | null;
export type MobileUiMode = "recruiting" | "playing" | "ended";

export interface MvMessage {
  readonly id: string;
  readonly dayNumber: number;
  readonly kind: SpeechChannel | "system";
  readonly speakerId: string | null;
  readonly speakerName: string | null;
  readonly title: string;
  readonly body: string;
  readonly icon: string;
  readonly avatarUrl: string | null;
  readonly participantKind: ParticipantKind | null;
}

export interface MvParticipant {
  readonly id: string;
  readonly name: string;
  readonly alive: boolean;
  readonly sub: string;
  readonly icon: string;
  readonly isSelf: boolean;
  readonly co: string | null;
  readonly speechCount: number;
  readonly avatarUrl: string | null;
  readonly participantKind: ParticipantKind | null;
}

export interface Memo {
  readonly id: string;
  readonly title: string;
  readonly sub: string;
  readonly icon: string;
  readonly pinned: boolean;
}

export interface MvSettings {
  readonly autoDark: boolean;
  readonly notifications: boolean;
}

export const MOBILE_CHANNEL_LABELS: Readonly<Record<SpeechChannel, string>> = {
  public: "通常発言",
  monologue: "独り言",
  wolf: "囁き",
  grave: "霊界",
};
