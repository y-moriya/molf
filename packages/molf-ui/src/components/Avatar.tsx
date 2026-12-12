import { useState } from "react";
import type { ParticipantKind } from "../types";

interface AvatarProps {
  readonly displayName: string;
  readonly avatarUrl?: string | null | undefined;
  readonly participantKind?: ParticipantKind | null | undefined;
  readonly seedKey?: string | undefined;
  readonly size?: "sm" | "md" | undefined;
}

const AVATAR_TONES = [
  "#1f6feb",
  "#2da44e",
  "#8250df",
  "#bf8700",
  "#cf222e",
  "#0e8a16",
  "#5319e7",
  "#006b75",
] as const;

function pickTone(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length] ?? AVATAR_TONES[0];
}

export function Avatar(props: AvatarProps) {
  const {
    displayName,
    avatarUrl,
    participantKind,
    seedKey,
    size = "md",
  } = props;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imgFailed = failedUrl === avatarUrl;

  const sizeClass = size === "sm" ? "avatar avatar-sm" : "avatar avatar-md";

  if (typeof avatarUrl === "string" && avatarUrl.length > 0 && !imgFailed) {
    return (
      <span className={sizeClass}>
        <img
          src={avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="avatar-img"
          onError={() => setFailedUrl(avatarUrl)}
        />
      </span>
    );
  }

  if (participantKind === "ai_agent" || participantKind === "bot") {
    return (
      <span
        className={`${sizeClass} avatar-ai`}
        aria-hidden="true"
        title={participantKind === "ai_agent" ? "AIエージェント" : "Bot"}
      >
        <svg viewBox="0 0 24 24" className="avatar-svg" fill="none">
          <title>
            {participantKind === "ai_agent" ? "AIエージェント" : "Bot"}
          </title>
          <rect
            x="5"
            y="7"
            width="14"
            height="11"
            rx="3"
            stroke="currentColor"
            strokeWidth="2"
          />
          <circle cx="9.5" cy="12" r="1.4" fill="currentColor" />
          <circle cx="14.5" cy="12" r="1.4" fill="currentColor" />
          <path
            d="M12 4v3M9 15.5h6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }

  if (participantKind === "npc") {
    return (
      <span className={`${sizeClass} avatar-npc`} aria-hidden="true">
        NPC
      </span>
    );
  }

  const trimmed = displayName.trim();
  const initial = trimmed.length > 0 ? (Array.from(trimmed)[0] ?? "?") : "?";
  const bg = pickTone(seedKey ?? displayName);

  return (
    <span
      className={`${sizeClass} avatar-initial`}
      style={{ backgroundColor: bg }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}
