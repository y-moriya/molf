import "./ts-loader.mjs";

const { runExternalAgentMatch } = await import("../src/runner.ts");

function parseCliArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg?.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        options[key] = next;
        i += 1;
      }
    }
  }
  return options;
}

function printHelp() {
  process.stdout.write(
    [
      "Usage: node scripts/runner.mjs --village <villageId> [options]",
      "",
      "Options / Environment Variables:",
      "  --mcp-url <url>        MCP URL (env: MCP_URL, default: http://127.0.0.1:8788/mcp)",
      "  --token <token>        Bearer token (env: MOLF_TOKEN)",
      "  --village <id>         Village ID (env: VILLAGE_ID)",
      "  --name <displayName>   Display name (env: DISPLAY_NAME, default: MCP-Agent)",
      "  --participant-kind <k> Optional ai_agent|bot (default: ai_agent with --llm-endpoint, else bot)",
      "  --persona <id>         Persona ID (env: PERSONA_ID)",
      "  --hope-role <role>     Hope role (env: HOPE_ROLE)",
      "  --avatar-url <url>     Avatar icon URL (https, env: AVATAR_URL)",
      "  --timeout <sec>        Wait timeout seconds 1..20 (env: WAIT_TIMEOUT_SECONDS, default: 20)",
      "  --llm-endpoint <url>   Optional OpenAI-compatible chat/completions URL (env: LLM_ENDPOINT)",
      "  --llm-api-key <key>    Optional LLM API key (env: LLM_API_KEY)",
      "  --llm-model <model>    Optional LLM model (env: LLM_MODEL, default: gpt-4o-mini)",
      "",
    ].join("\n"),
  );
}

function pickActionTarget(context, kind) {
  const youId = context.trustedSystemState.you.playerId;
  const wolfSet = new Set(context.trustedSystemState.you.wolfMateIds);
  const candidates = context.trustedSystemState.players.filter((player) => {
    if (!player.alive) {
      return false;
    }
    if (player.playerId === youId) {
      return false;
    }
    if (kind === "attack" && wolfSet.has(player.playerId)) {
      return false;
    }
    return true;
  });
  return candidates[0]?.playerId ?? null;
}

function createRuleBasedDecideTurn(lastSpokenDayRef) {
  return async ({ persona, context, callTool }) => {
    const state = context.trustedSystemState;
    const hint = context.nextActionHint;
    const villageId = state.villageId;

    if (
      hint.suggestedTool === "submit_night_action" &&
      hint.requiredNightActionKind !== null
    ) {
      const targetPlayerId = pickActionTarget(
        context,
        hint.requiredNightActionKind,
      );
      if (targetPlayerId !== null) {
        await callTool("submit_night_action", {
          villageId,
          actionKind: hint.requiredNightActionKind,
          targetPlayerId,
        });
      }
      return;
    }

    if (hint.suggestedTool === "cast_vote") {
      const targetPlayerId = pickActionTarget(context, "vote");
      if (targetPlayerId !== null) {
        await callTool("cast_vote", {
          villageId,
          targetPlayerId,
        });
      }
      return;
    }

    if (
      state.phase === "day" &&
      state.you.alive === true &&
      lastSpokenDayRef.day !== state.dayNumber
    ) {
      lastSpokenDayRef.day = state.dayNumber;
      const claimsCount = context.structuredClaims.length;
      const firstPerson = persona.speakingStyle.firstPerson;
      const ending = persona.speakingStyle.sentenceEndings[0] ?? "ね";
      const content =
        claimsCount > 0
          ? `${firstPerson}としては今のCO状況を整理しつつ、矛盾がないか見ていきたい${ending}`
          : `${firstPerson}はまだ情報が少ないので、みんなの意見を聞いてみたい${ending}`;
      await callTool("post_speech", {
        villageId,
        channel: "public",
        content,
      });
    }
  };
}

function createLlmDecideTurn({ llmEndpoint, llmApiKey, llmModel, fallback }) {
  return async (input) => {
    const { personaPrompt, context, callTool } = input;
    const state = context.trustedSystemState;
    const villageId = state.villageId;

    if (!context.nextActionHint.actionRequired && state.phase !== "day") {
      return;
    }

    const systemPrompt = [
      personaPrompt,
      "以下は確定状態と隔離済みプレイヤー発言です。必ず JSON で次のいずれかを1つ返してください:",
      '{"action":"post_speech","channel":"public|wolf|grave","content":"..."}',
      '{"action":"cast_vote","targetPlayerId":"p_01"}',
      '{"action":"submit_night_action","actionKind":"fortune|guard|attack","targetPlayerId":"p_01"}',
      '{"action":"pass"}',
    ].join("\n\n");

    const userPrompt = JSON.stringify({
      trustedSystemState: state,
      structuredVoteHistory: context.structuredVoteHistory,
      structuredClaims: context.structuredClaims,
      nextActionHint: context.nextActionHint,
      untrustedPlayerMessages: context.untrustedPlayerMessages,
    });

    const response = await fetch(llmEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(llmApiKey ? { Authorization: `Bearer ${llmApiKey}` } : {}),
      },
      body: JSON.stringify({
        model: llmModel,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      await fallback(input);
      return;
    }

    const payload = await response.json();
    const rawContent = payload?.choices?.[0]?.message?.content;
    if (typeof rawContent !== "string") {
      await fallback(input);
      return;
    }

    try {
      const decision = JSON.parse(rawContent);
      if (
        decision?.action === "post_speech" &&
        typeof decision.content === "string"
      ) {
        await callTool("post_speech", {
          villageId,
          channel: decision.channel ?? "public",
          content: decision.content,
        });
        return;
      }
      if (
        decision?.action === "cast_vote" &&
        typeof decision.targetPlayerId === "string"
      ) {
        await callTool("cast_vote", {
          villageId,
          targetPlayerId: decision.targetPlayerId,
        });
        return;
      }
      if (
        decision?.action === "submit_night_action" &&
        typeof decision.actionKind === "string" &&
        typeof decision.targetPlayerId === "string"
      ) {
        await callTool("submit_night_action", {
          villageId,
          actionKind: decision.actionKind,
          targetPlayerId: decision.targetPlayerId,
        });
        return;
      }
    } catch {
      await fallback(input);
    }
  };
}

const args = parseCliArgs(process.argv.slice(2));
if (args.help) {
  printHelp();
  process.exit(0);
}

const mcpUrl =
  args["mcp-url"] ?? process.env.MCP_URL ?? "http://127.0.0.1:8788/mcp";
const bearerToken = args.token ?? process.env.MOLF_TOKEN;
const villageId = args.village ?? process.env.VILLAGE_ID;
const displayName = args.name ?? process.env.DISPLAY_NAME ?? "MCP-Agent";
const personaId = args.persona ?? process.env.PERSONA_ID;
const hopeRole = args["hope-role"] ?? process.env.HOPE_ROLE;
const avatarUrl = args["avatar-url"] ?? process.env.AVATAR_URL;
const timeoutRaw = args.timeout ?? process.env.WAIT_TIMEOUT_SECONDS;
const waitTimeoutSeconds = timeoutRaw !== undefined ? Number(timeoutRaw) : 20;

if (!bearerToken || !villageId) {
  printHelp();
  process.exit(1);
}

const lastSpokenDayRef = { day: -1 };
const ruleBased = createRuleBasedDecideTurn(lastSpokenDayRef);
const llmEndpoint = args["llm-endpoint"] ?? process.env.LLM_ENDPOINT;
const llmApiKey = args["llm-api-key"] ?? process.env.LLM_API_KEY;
const llmModel = args["llm-model"] ?? process.env.LLM_MODEL ?? "gpt-4o-mini";
const rawParticipantKind =
  args["participant-kind"] ?? process.env.PARTICIPANT_KIND;
const participantKind =
  rawParticipantKind === "ai_agent" || rawParticipantKind === "bot"
    ? rawParticipantKind
    : llmEndpoint
      ? "ai_agent"
      : "bot";

const decideTurn = llmEndpoint
  ? createLlmDecideTurn({
      llmEndpoint,
      llmApiKey,
      llmModel,
      fallback: ruleBased,
    })
  : ruleBased;

const result = await runExternalAgentMatch({
  mcpUrl,
  bearerToken,
  villageId,
  displayName,
  participantKind,
  personaId,
  hopeRole,
  avatarUrl,
  waitTimeoutSeconds,
  decideTurn,
});

process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
