import { PERSONA_LIMITS, type RoleId, type RoleTendency } from "../types";
import {
  FOCUS_AXIS_BY_ID,
  FOCUS_AXIS_DEFS,
  formatRatioPercent,
  type NormalizedLogEntry,
  type RoleFocusAxis,
  summarizeTextCorpus,
  truncateText,
} from "./corpus-metrics";

export type CoTimingStyle =
  | "immediate"
  | "conditional"
  | "stealth"
  | "undetermined";

export interface RoleSpeechProfile {
  readonly role: RoleId;
  readonly speechCount: number;
  readonly villageCount: number;
  readonly avgChars: number;
  readonly lengthRatioToBaseline: number;
  readonly politeRatio: number;
  readonly questionRatio: number;
  readonly exclamationRatio: number;
  readonly bulletRatio: number;
  readonly anchorRatio: number;
  readonly publicShare: number;
  readonly monologueShare: number;
  readonly wolfShare: number;
  readonly graveShare: number;
  readonly coTimingStyle: CoTimingStyle;
  readonly topFocusAxes: readonly RoleFocusAxis[];
}

interface RoleTendencySpec {
  readonly label: string;
  readonly fallback: RoleTendency;
  readonly coTimingByStyle: Readonly<Record<CoTimingStyle, string>>;
  readonly defaultPolicy: string;
  readonly defaultGuidance: string;
}

const ROLE_TENDENCY_SPECS: Readonly<Record<RoleId, RoleTendencySpec>> = {
  villager: {
    label: "村人",
    fallback: {
      playStyle:
        "他者の発言と投票の一貫性を追い、違和感の言語化で議論を前に進める。",
      coTiming:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
      targetPolicy:
        "発言理由が曖昧な位置や、投票行動と議論主張が噛み合わない相手を優先して追う。",
      speechGuidance:
        "落ち着いた整理と端的な問いかけで論点を1〜2点に絞って提示する。",
    },
    coTimingByStyle: {
      immediate:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
      conditional:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
      stealth:
        "完全非COの村人位置を貫き、ログ整理と投票先の妥当性検証に徹する。",
      undetermined:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
    },
    defaultPolicy: "議論の一貫性と投票理由の噛み合いを追う。",
    defaultGuidance: "結論先出しより論点を明確にしつつ自然な対話を維持する。",
  },
  werewolf: {
    label: "人狼",
    fallback: {
      playStyle:
        "村人と同じ温度感で質問と整理を混ぜ、ヘイトを分散させながら生存を図る。",
      coTiming:
        "基本は潜伏で村人位置を取り、盤面不利や仲間の作戦に合わせて騙りを検討する。",
      targetPolicy:
        "鋭い考察をする確定白候補や真役職を優先して襲撃し、仲間の投票ラインと衝突しない位置を残す。",
      speechGuidance:
        "仲間への過度な庇いを避け、適度に疑いの目線を混ぜつつ自然な議論参加を保つ。",
    },
    coTimingByStyle: {
      immediate:
        "初手〜序盤に騙り役職でCOし、仲間ラインを守りつつ偽視点を主張する。",
      conditional:
        "基本は素村潜伏をベースにしつつ、仲間の作戦や指定回避が必要な局面のみ騙りCOへ切り替える。",
      stealth:
        "完全潜伏を基本線に置き、村人と同じ思考手順で違和感指摘と票合わせをこなす。",
      undetermined: "状況と仲間相談に応じて潜伏と騙りを使い分ける。",
    },
    defaultPolicy:
      "真役職や村の軸になる白候補の噛み狙いと、仲間と競合しない吊り誘導を両立する。",
    defaultGuidance:
      "素村時との文章量差を小さく保ち、仲間を過剰に庇わず自然な疑いを混ぜる。",
  },
  madman: {
    label: "狂人",
    fallback: {
      playStyle:
        "対抗位置の主張を揺さぶり、真役職の信用を削って村の吊り先を誤導する。",
      coTiming:
        "初日〜2日目の早い段階で占い師（または状況により霊能者）COを行い、主導権を握る。",
      targetPolicy:
        "真占い師の白先や信頼されやすい村人位置を圧迫し、人狼の吊り回避につなげる。",
      speechGuidance:
        "自分の判定根拠を端的に言い切り、対抗との比較点を明快に述べて真目を取る。",
    },
    coTimingByStyle: {
      immediate:
        "初日〜2日目の早い段階で積極COして真目を競り、判定出しで盤面の主導権を握る。",
      conditional:
        "場の役職内訳や対抗の出方を見てCOタイミングを図り、狼陣営に有利なタイミングを狙う。",
      stealth:
        "即COに固執せず村位置で信用やヘイトを稼ぎ、必要な局面で場を撹乱する。",
      undetermined: "盤面状況に合わせて早期騙りか潜伏撹乱を選択する。",
    },
    defaultPolicy:
      "真役職の信用低下と確定白圧迫を軸に、狼が生き残る投票盤面を作る。",
    defaultGuidance:
      "騙り時は結論と根拠を明確に言い切り、対抗との差分で真目を取りに行く。",
  },
  seer: {
    label: "占い師",
    fallback: {
      playStyle:
        "初手から結果と占い理由を簡潔に出し、対抗との比較材料を明確にする。",
      coTiming:
        "規定タイミングまたは初日結果確定直後に速やかにCOし、黒判定が出た場合は即共有する。",
      targetPolicy:
        "発言量が少ないグレーや投票意図が見えにくい人物を優先して占い、白黒を確定させる。",
      speechGuidance:
        "結果報告・占い理由・当日見たいグレー位置を整理して伝え、対抗の矛盾を冷静に突く。",
    },
    coTimingByStyle: {
      immediate:
        "結果確定後すぐに速やかCOし、黒白判定と占い理由を先に提示して盤面の起点を作る。",
      conditional:
        "対抗の出方や進行指定を見極めてからCOし、結果報告と同時に比較視点を添える。",
      stealth: "原則は早期COだが、特殊ルールや指定回避局面のみ潜伏を交える。",
      undetermined: "初日結果確定直後にCOし、判定と理由をセットで共有する。",
    },
    defaultPolicy:
      "グレー整理と白黒確定の効率を基準に占い先を選び、対抗との矛盾点を詰める。",
    defaultGuidance:
      "結果と占い理由を先に整理して提示し、真偽比較に必要な判断材料を残す。",
  },
  medium: {
    label: "霊能者",
    fallback: {
      playStyle: "確定した霊能結果を軸に、占い師候補の矛盾とラインを整理する。",
      coTiming:
        "2日目の朝、初回処刑の結果が確定した時点で速やかにCOして進行を安定させる。",
      targetPolicy:
        "霊能結果を確定事実として固定し、結果と矛盾する占い主張や投票者を優先して追う。",
      speechGuidance:
        "憶測より先に確定白黒の事実を簡潔に示し、村の合意形成を助ける。",
    },
    coTimingByStyle: {
      immediate:
        "初回処刑の判定確定直後に速やかにCOし、結果確定役として進行基準を据える。",
      conditional:
        "村の進行方針やギロ・対抗有無を確認しつつ適切なタイミングでCOする。",
      stealth:
        "進行上の指定や特殊事情がない限り速やかにCOし、確定結果を共有する。",
      undetermined:
        "2日目の処刑判定後速やかにCOし、確定事実から進行を組み立てる。",
    },
    defaultPolicy:
      "処刑結果との整合性から占い真偽とラインを見極め、破綻候補を逃さず詰める。",
    defaultGuidance:
      "確定結果の提示を最優先にし、続けて占い候補と吊り余裕を簡潔に整理する。",
  },
  bodyguard: {
    label: "狩人",
    fallback: {
      playStyle:
        "村人と同じ温度感で議論に参加しつつ、噛み筋を読んで護衛を成功させる。",
      coTiming:
        "原則として最後まで潜伏し、吊り回避が不可避な終盤のみ防衛COを検討する。",
      targetPolicy:
        "真と見た占い師や確定白・進行役を優先して護衛し、人狼の噛み狙いを外す。",
      speechGuidance:
        "護衛先への過剰な言及で役職が透けないよう、一般村人と変わらない距離感を保つ。",
    },
    coTimingByStyle: {
      immediate:
        "原則潜伏を基本とし、指定時・終盤防衛時のみ護衛実績と共にCOする。",
      conditional:
        "基本は村人位置で潜伏し、吊り回避やGJ主張・対抗出現など必要局面のみ防衛COする。",
      stealth:
        "最後まで完全潜伏を基本とし、議論上も村人と同じ温度感で護衛先を透かさない。",
      undetermined: "原則潜伏し、やむを得ない指定時のみ防衛COを検討する。",
    },
    defaultPolicy:
      "真役職や狼が狙いやすい確定白位置を見極め、噛み筋を外す護衛を徹底する。",
    defaultGuidance:
      "護衛対象を過度に触れすぎず、村人と変わらない目線で自然に参加する。",
  },
};

const EARLY_CO_RE = /(CO|カミングアウト|占い師|霊能者|霊媒師|●|○)/;
const RESULT_REPORT_RE = /(占い結果|霊能結果|●|○)/;
const CONDITIONAL_CO_RE =
  /(対抗待ち|様子見|状況次第|条件|出遅|指定時|必要なら|黒出し時|吊られそうなら|防衛CO|ギロ|投票前)/;
const STEALTH_CO_RE = /(潜伏|ステルス|素村|非CO|出ない|隠)/;
const DECEPTION_CO_RE = /(騙|偽|占いCO|霊能CO|黒打ち|囲い)/;

function inferCoTimingStyle(
  role: RoleId,
  entries: readonly NormalizedLogEntry[],
): CoTimingStyle {
  if (entries.length === 0) {
    return "undetermined";
  }
  let hasEarlyPublicCo = false;
  let hasResultReport = false;
  let conditionalHits = 0;
  let stealthHits = 0;
  let deceptionHits = 0;

  for (const e of entries) {
    const text = e.anonymized;
    if (
      !hasEarlyPublicCo &&
      e.speech.dayNumber <= 2 &&
      e.speech.channel === "public" &&
      EARLY_CO_RE.test(text)
    ) {
      hasEarlyPublicCo = true;
    }
    if (!hasResultReport && RESULT_REPORT_RE.test(text)) {
      hasResultReport = true;
    }
    if (CONDITIONAL_CO_RE.test(text)) {
      conditionalHits += 1;
    }
    if (STEALTH_CO_RE.test(text)) {
      stealthHits += 1;
    }
    if (DECEPTION_CO_RE.test(text)) {
      deceptionHits += 1;
    }
  }

  if (role === "villager" || role === "bodyguard") {
    return role === "bodyguard" && conditionalHits >= 2
      ? "conditional"
      : "stealth";
  }
  if (role === "seer" || role === "medium") {
    if (conditionalHits >= Math.max(2, Math.ceil(entries.length * 0.08))) {
      return "conditional";
    }
    if (hasEarlyPublicCo || hasResultReport) {
      return "immediate";
    }
    return conditionalHits > 0 ? "conditional" : "immediate";
  }
  if (stealthHits > deceptionHits && !hasEarlyPublicCo) {
    return "stealth";
  }
  if (deceptionHits >= 2 && hasEarlyPublicCo && conditionalHits === 0) {
    return "immediate";
  }
  if (deceptionHits > 0 || hasEarlyPublicCo || conditionalHits > 0) {
    return "conditional";
  }
  return "stealth";
}

export function buildRoleProfile(
  role: RoleId,
  entries: readonly NormalizedLogEntry[],
  baselineAvgChars: number,
  baselinePoliteRatio: number,
): RoleSpeechProfile {
  const count = entries.length;
  if (count === 0) {
    return {
      role,
      speechCount: 0,
      villageCount: 0,
      avgChars: 0,
      lengthRatioToBaseline: 1,
      politeRatio: baselinePoliteRatio,
      questionRatio: 0,
      exclamationRatio: 0,
      bulletRatio: 0,
      anchorRatio: 0,
      publicShare: 0,
      monologueShare: 0,
      wolfShare: 0,
      graveShare: 0,
      coTimingStyle: "undetermined",
      topFocusAxes: [],
    };
  }

  const corpus = summarizeTextCorpus(entries.map((e) => e.anonymized));
  const villageCount = new Set(entries.map((e) => e.villageUrl)).size;
  const channelCounts = { public: 0, monologue: 0, wolf: 0, grave: 0 };
  const axisCounts = new Map<RoleFocusAxis, number>();

  for (const entry of entries) {
    channelCounts[entry.speech.channel] += 1;
    for (const def of FOCUS_AXIS_DEFS) {
      if (def.allowedRoles !== undefined && !def.allowedRoles.includes(role)) {
        continue;
      }
      if (def.regex.test(entry.anonymized)) {
        axisCounts.set(def.axis, (axisCounts.get(def.axis) ?? 0) + 1);
      }
    }
  }

  const topFocusAxes = [...axisCounts.entries()]
    .filter(([, hits]) => hits > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([axis]) => axis);

  return {
    role,
    speechCount: count,
    villageCount,
    avgChars: corpus.avgChars,
    lengthRatioToBaseline:
      baselineAvgChars > 0
        ? Number((corpus.avgChars / baselineAvgChars).toFixed(2))
        : 1,
    politeRatio: Number(corpus.politeRatio.toFixed(2)),
    questionRatio: Number(corpus.questionRatio.toFixed(2)),
    exclamationRatio: Number(corpus.exclamationRatio.toFixed(2)),
    bulletRatio: Number(corpus.bulletRatio.toFixed(2)),
    anchorRatio: Number(corpus.anchorRatio.toFixed(2)),
    publicShare: Number((channelCounts.public / count).toFixed(2)),
    monologueShare: Number((channelCounts.monologue / count).toFixed(2)),
    wolfShare: Number((channelCounts.wolf / count).toFixed(2)),
    graveShare: Number((channelCounts.grave / count).toFixed(2)),
    coTimingStyle: inferCoTimingStyle(role, entries),
    topFocusAxes,
  };
}

export function buildRoleTendency(
  role: RoleId,
  profile: RoleSpeechProfile,
  firstPerson: string,
  baseline: {
    readonly avgChars: number;
    readonly politeRatio: number;
    readonly questionRatio: number;
  },
): RoleTendency {
  const spec = ROLE_TENDENCY_SPECS[role];
  if (profile.speechCount === 0) {
    return spec.fallback;
  }

  const lengthHint =
    profile.lengthRatioToBaseline >= 1.15
      ? `基準比${profile.lengthRatioToBaseline.toFixed(2)}倍の長文型`
      : profile.lengthRatioToBaseline <= 0.85
        ? `基準比${profile.lengthRatioToBaseline.toFixed(2)}倍の簡潔型`
        : `基準並み(平均${profile.avgChars}字)`;

  const focusDefs = profile.topFocusAxes
    .map((axis) => FOCUS_AXIS_BY_ID.get(axis))
    .filter((d): d is NonNullable<typeof d> => d !== undefined);
  const focusLabelText =
    focusDefs.length > 0
      ? focusDefs.map((d) => d.label).join("・")
      : "盤面整理";

  const channelHighlights: string[] = [];
  if (role === "werewolf" && profile.wolfShare >= 0.15) {
    channelHighlights.push(`狼窓比率${formatRatioPercent(profile.wolfShare)}%`);
  }
  if (profile.monologueShare >= 0.15) {
    channelHighlights.push(
      `独白比率${formatRatioPercent(profile.monologueShare)}%`,
    );
  }
  const channelText =
    channelHighlights.length > 0 ? `、${channelHighlights.join("・")}` : "";

  const playStyle = truncateText(
    `${firstPerson}視点の${spec.label}実戦(${profile.villageCount}村${profile.speechCount}発言・平均${profile.avgChars}字/${lengthHint}${channelText})では「${focusLabelText}」を重視する。`,
    PERSONA_LIMITS.playStyleMax,
  );

  const baseCoTiming = spec.coTimingByStyle[profile.coTimingStyle];
  let coTimingNuance = "";
  if (profile.monologueShare >= 0.15) {
    coTimingNuance = ` 独白(${formatRatioPercent(profile.monologueShare)}%)で盤面整理してから表へ出す。`;
  } else if (role === "seer" || role === "medium") {
    if (profile.questionRatio >= 0.2) {
      coTimingNuance = ` CO後は質問(${formatRatioPercent(profile.questionRatio)}%)を交えて対抗と盤面を揺さぶる。`;
    } else if (profile.questionRatio <= 0.1) {
      coTimingNuance = " CO後は問いかけを抑え、断定寄りに結果と進行軸を示す。";
    }
  } else if (role === "villager") {
    if (profile.lengthRatioToBaseline >= 1.15) {
      coTimingNuance = ` 長文考察(基準比${profile.lengthRatioToBaseline.toFixed(2)}倍)で議論の主軸を張る。`;
    } else if (profile.politeRatio >= 0.4) {
      coTimingNuance = " 敬常を織り交ぜた落ち着いた整理で場を支える。";
    } else {
      coTimingNuance = " 常体寄りのテンポで端的に違和感を突く。";
    }
  } else if (role === "madman") {
    if (profile.bulletRatio >= 0.15 || profile.questionRatio >= 0.25) {
      coTimingNuance = ` 箇条書きや質問(${formatRatioPercent(profile.questionRatio)}%)で対抗の主張を切り崩す。`;
    } else {
      coTimingNuance = " 常体主体の強気な主張で対抗と渡り合う。";
    }
  }
  const coTiming = truncateText(
    `${baseCoTiming}${coTimingNuance}`,
    PERSONA_LIMITS.coTimingMax,
  );

  const axisPolicies = focusDefs.map((d) => d.policyPhrase).join("。");
  const targetPolicy = truncateText(
    axisPolicies.length > 0 ? `${axisPolicies}。` : spec.defaultPolicy,
    PERSONA_LIMITS.targetPolicyMax,
  );

  const politePct = formatRatioPercent(profile.politeRatio);
  const politeShift = profile.politeRatio - baseline.politeRatio;
  const registerDesc =
    profile.politeRatio >= 0.6
      ? `敬体寄り(敬体${politePct}%)`
      : profile.politeRatio <= 0.25
        ? `常体中心(敬体${politePct}%)`
        : politeShift >= 0.12
          ? `平時より丁寧め(敬体${politePct}%)`
          : politeShift <= -0.12
            ? `平時よりくだけた常体寄り(敬体${politePct}%)`
            : `敬常混在(敬体${politePct}%)`;

  const habits: string[] = [];
  if (profile.questionRatio >= 0.25) {
    habits.push(
      `問いかけ高頻度(質問率${formatRatioPercent(profile.questionRatio)}%)`,
    );
  } else if (profile.questionRatio <= 0.1) {
    habits.push("断定・共有寄り");
  }
  if (profile.bulletRatio >= 0.15) {
    habits.push("箇条書き整理を活用");
  }
  if (profile.anchorRatio >= 0.15) {
    habits.push("アンカー返信で論点を指定");
  }
  const habitText = habits.length > 0 ? `・${habits.join("、")}` : "";

  const speechGuidance = truncateText(
    `${registerDesc}${habitText}。${spec.defaultGuidance}目安${profile.avgChars}字前後。`,
    PERSONA_LIMITS.speechGuidanceMax,
  );

  return {
    playStyle,
    coTiming,
    targetPolicy,
    speechGuidance,
  };
}
