import TelegramBot from "node-telegram-bot-api";

const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const CR_API_TOKEN = process.env.CR_API_TOKEN;
const MY_PLAYER_TAG = process.env.MY_PLAYER_TAG || ""; // Opcional para !ultimo

if (!TELEGRAM_TOKEN || !CR_API_TOKEN) {
  console.error("Faltan TELEGRAM_TOKEN o CR_API_TOKEN en variables de entorno.");
  process.exit(1);
}

const API_BASE = "https://api.clashroyale.com/v1";
const bot = new TelegramBot(TELEGRAM_TOKEN, { polling: true });

// Diccionario base (añade aquí más cartas según veas en el battlelog)
const CARD_ES = {
  "Knight": "Caballero",
  "Archers": "Arqueras",
  "Arrows": "Flechas",
  "Fireball": "Bola de fuego",
  "Zap": "Descarga",
  "Hog Rider": "Montapuercos",
  "Musketeer": "Mosquetera",
  "Mini P.E.K.K.A": "Mini P.E.K.K.A",
  "Valkyrie": "Valquiria",
  "Skeleton Army": "Ejército de esqueletos",
  "The Log": "El tronco",
  "Mega Knight": "Megacaballero",
  "Electro Wizard": "Mago eléctrico",
  "Miner": "Minero",
  "Poison": "Veneno",
  "Inferno Tower": "Torre infernal",
  "Tesla": "Tesla",
  "Balloon": "Globo bombástico",
  "Freeze": "Hielo",
  "Ice Spirit": "Espíritu de hielo",
  "Skeletons": "Esqueletos",
  "Cannon": "Cañón",
  "Bats": "Murciélagos",
  "Goblin Barrel": "Barril de duendes",
  "Princess": "Princesa",
  "Rocket": "Cohete",
  "Tornado": "Tornado",
  "Pekka": "P.E.K.K.A"
};

function encodeTag(tag) {
  return encodeURIComponent(tag.startsWith("#") ? tag : `#${tag}`);
}

async function crFetch(path) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${CR_API_TOKEN}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`CR API ${res.status}: ${text}`);
  }
  return res.json();
}

function parseCommand(input) {
  const match = input.trim().match(/^!d\s+(\d+)\s+(.+)$/i);
  if (!match) return null;

  const trophies = Number(match[1]);
  const rest = match[2].trim();
  const clanMatch = rest.match(/^c:\s*(.+)$/i);

  if (clanMatch) {
    return { trophies, mode: "clan", query: clanMatch[1].trim() };
  }
  return { trophies, mode: "name", query: rest };
}

async function findClanMemberByTrophies(clanName, targetTrophies, tolerance = 250) {
  const data = await crFetch(`/clans?name=${encodeURIComponent(clanName)}&limit=10`);
  const clans = data.items || [];

  for (const clan of clans) {
    const membersData = await crFetch(`/clans/${encodeTag(clan.tag)}/members`);
    const members = membersData.items || [];

    let best = null;
    let bestDiff = Infinity;

    for (const m of members) {
      const diff = Math.abs((m.trophies ?? 0) - targetTrophies);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = m;
      }
    }

    if (best && bestDiff <= tolerance) {
      return { clan, member: best };
    }
  }
  return null;
}

function buildCopyDeckUrl(cards) {
  if (!cards || cards.length !== 8) return null;
  const ids = cards.map((c) => c.id).join(";");
  return `https://link.clashroyale.com/deck/en?deck=${ids}`;
}

function formatDeckMessage(headerLines, cards) {
  if (!cards || cards.length === 0) {
    return `${headerLines.join("\n")}\nSin mazo reciente en el battlelog.`;
  }

  const names = cards.map((c) => CARD_ES[c.name] || c.name);
  const avgElixir = (
    cards.reduce((sum, c) => sum + (c.elixirCost ?? 0), 0) / cards.length
  ).toFixed(1);

  const link = buildCopyDeckUrl(cards);
  const lines = [
    ...headerLines,
    `Elixir medio: ${avgElixir}`,
    `Cartas: ${names.join(", ")}`,
  ];
  if (link) lines.push(`Copiar mazo: ${link}`);
  return lines.join("\n");
}

async function getLastOpponentDeck(playerTag) {
  const battles = await crFetch(`/players/${encodeTag(playerTag)}/battlelog`);
  if (!Array.isArray(battles) || battles.length === 0) return null;

  const last = battles[0];
  const opp = last.opponent?.[0];
  return {
    type: last.type?.name || last.type || "battle",
    oppName: opp?.name || "Desconocido",
    oppTag: opp?.tag || "",
    cards: opp?.cards || [],
  };
}

bot.on("message", async (msg) => {
  const text = msg.text?.trim();
  if (!text) return;

  const chatId = msg.chat.id;

  try {
    if (/^!ultimo$/i.test(text)) {
      if (!MY_PLAYER_TAG) {
        await bot.sendMessage(chatId, "Configura MY_PLAYER_TAG en las variables de entorno para usar !ultimo.");
        return;
      }
      const battle = await getLastOpponentDeck(MY_PLAYER_TAG);
      if (!battle) {
        await bot.sendMessage(chatId, "No encontré partidas recientes.");
        return;
      }
      const out = formatDeckMessage(
        [`Última partida (${battle.type})`, `Rival: ${battle.oppName} (${battle.oppTag})`],
        battle.cards
      );
      await bot.sendMessage(chatId, out, { disable_web_page_preview: true });
      return;
    }

    if (!/^!d\b/i.test(text)) return;

    const parsed = parseCommand(text);
    if (!parsed) {
      await bot.sendMessage(chatId, "Uso: !d 2700 c: NombreClan");
      return;
    }

    if (parsed.mode === "name") {
      await bot.sendMessage(
        chatId,
        "La API oficial no busca jugadores por nombre sin clan. Usa: !d " +
          parsed.trophies +
          " c: NombreClan"
      );
      return;
    }

    const found = await findClanMemberByTrophies(parsed.query, parsed.trophies);
    if (!found) {
      await bot.sendMessage(
        chatId,
        `No encontré miembro cerca de ${parsed.trophies} trofeos en "${parsed.query}".`
      );
      return;
    }

    const { clan, member } = found;
    const battle = await getLastOpponentDeck(member.tag);

    const out = formatDeckMessage(
      [
        `Clan: ${clan.name} (${clan.tag})`,
        `Jugador: ${member.name} (${member.tag}) — ${member.trophies}🏆`,
        `Último rival: ${battle?.oppName || "?"}`,
      ],
      battle?.cards || []
    );

    await bot.sendMessage(chatId, out, { disable_web_page_preview: true });
  } catch (err) {
    await bot.sendMessage(chatId, `Error: ${err.message}`);
  }
});
