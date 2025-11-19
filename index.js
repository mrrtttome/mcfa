require("dotenv").config();
const fs = require("fs");
const path = require("path");
const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionsBitField,
} = require("discord.js");

const TOKEN = process.env.TOKEN;

// ENV CHANNELS
const PUBLIC_MCFA_CHANNEL = process.env.MCFA_CHANNEL_ID;
const STAFF_PRIVATE_CHANNEL = process.env.STAFF_PRIVATE_CHANNEL_ID;

// CONFIG
const PREFIX = "?";
const REQUIRED_INVITES = 2;
const MCFA_FILE = path.join(__dirname, "mcfa.json");

// Ensure stock file
if (!fs.existsSync(MCFA_FILE)) {
  fs.writeFileSync(MCFA_FILE, JSON.stringify({ stock: [] }, null, 2));
}

function loadStock() {
  return JSON.parse(fs.readFileSync(MCFA_FILE, "utf8"));
}
function saveStock(data) {
  fs.writeFileSync(MCFA_FILE, JSON.stringify(data, null, 2));
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.Message],
});

client.once("ready", () => {
  console.log(`✅ ${client.user.tag} is online.`);
});

// Count invites
async function getInviteUsesForUser(guild, userId) {
  try {
    const invites = await guild.invites.fetch();
    let total = 0;
    invites.forEach(inv => {
      if (inv.inviter && inv.inviter.id === userId) total += inv.uses ?? 0;
    });
    return total;
  } catch {
    return 0;
  }
}

function countClaims(userId) {
  const data = loadStock();
  return data.stock.filter(i => i.takenBy === userId).length;
}

function getMaxClaims(invites) {
  return Math.floor(invites / REQUIRED_INVITES);
}

async function staffLog(content, files = []) {
  try {
    const ch = await client.channels.fetch(STAFF_PRIVATE_CHANNEL);
    await ch.send({ content, files });
  } catch {}
}

// COMMANDS
client.on("messageCreate", async (msg) => {
  if (msg.author.bot || !msg.guild) return;
  if (!msg.content.startsWith(PREFIX)) return;

  const [cmdRaw, ...rest] = msg.content.slice(PREFIX.length).trim().split(/\s+/);
  const cmd = cmdRaw.toLowerCase();
  const args = rest.join(" ");

  if (cmd === "help") {
    return msg.reply("Commands:\n`?setupmcfa` • `?addmcfa` • `?stock` • `?invites`");
  }

  if (cmd === "setupmcfa") {
    if (!msg.member.permissions.has(PermissionsBitField.Flags.Administrator))
      return msg.reply("❌ Admin only.");

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("🌌 **MCFA Premium Access System**")
      .setDescription(
        "Welcome to the MCFA Auto System.\n\n" +
        `🔸 **${REQUIRED_INVITES} invites = 1 MCFA account**\n` +
        "🔸 Upload screenshot\n\n" +
        "Click button below to begin."
      )
      .setThumbnail(client.user.displayAvatarURL())
      .setFooter({ text: "MCFA Bot" });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("get_mcfa")
        .setLabel("🚀 Get MCFA")
        .setStyle(ButtonStyle.Primary)
    );

    const channel = await client.channels.fetch(PUBLIC_MCFA_CHANNEL);
    await channel.send({ embeds: [embed], components: [row] });

    return msg.reply("✅ MCFA embed posted.");
  }

  if (cmd === "addmcfa") {
    if (!msg.member.permissions.has(PermissionsBitField.Flags.Administrator))
      return msg.reply("❌ Admin only.");

    const email = args.match(/email:([^ ]+)/i)?.[1];
    const pass = args.match(/password:([^ ]+)/i)?.[1];
    if (!email || !pass) return msg.reply("❌ Use: `?addmcfa email:xxx password:yyy`");

    const data = loadStock();
    const item = {
      email, password: pass,
      available: true,
      staffMessageId: null,
    };
    data.stock.push(item);
    saveStock(data);

    const ch = await client.channels.fetch(STAFF_PRIVATE_CHANNEL);
    const m = await ch.send(`email: ${email}\npassword: ${pass}\nstatus: available`);
    item.staffMessageId = m.id;
    saveStock(data);

    await msg.reply("✅ Added & posted to staff channel.");
    return;
  }

  if (cmd === "stock") {
    const d = loadStock();
    return msg.reply(
      `📦 Total: ${d.stock.length}\nAvailable: ${d.stock.filter(i => i.available).length}`
    );
  }

  if (cmd === "invites") {
    const inv = await getInviteUsesForUser(msg.guild, msg.author.id);
    return msg.reply(`🔢 You have **${inv} invites**`);
  }
});

// BUTTON HANDLER
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton() || interaction.customId !== "get_mcfa") return;

  await interaction.deferReply({ ephemeral: true });

  const guild = interaction.guild;
  const user = interaction.user;

  const invites = await getInviteUsesForUser(guild, user.id);
  const claimed = countClaims(user.id);
  const maxAllowed = getMaxClaims(invites);

  if (invites < REQUIRED_INVITES)
    return interaction.editReply(`❌ Need **${REQUIRED_INVITES}+ invites**.`);

  if (claimed >= maxAllowed)
    return interaction.editReply(
      `❌ Limit reached.\nInvites: **${invites}** → Accounts allowed: **${maxAllowed}**`
    );

  try {
    const dm = await user.createDM();
    await interaction.editReply("📩 Check your DMs!");

    const prompt = await dm.send(
      "📸 Upload your YouTube subscription screenshot."
    );

    const collector = dm.createMessageCollector({
      filter: m => m.author.id === user.id && m.attachments.size > 0,
      time: 15 * 1000 * 60,
      max: 1,
    });

    collector.on("collect", async (msg) => {
      const file = msg.attachments.first();
      await staffLog(`📸 Screenshot from ${user.tag}`, [file.url]);

      const data = loadStock();
      const item = data.stock.find(i => i.available);

      if (!item)
        return dm.send("❌ Out of stock.");

      item.available = false;
      item.takenBy = user.id;
      saveStock(data);

      if (item.staffMessageId) {
        const ch = await client.channels.fetch(STAFF_PRIVATE_CHANNEL);
        const m = await ch.messages.fetch(item.staffMessageId);
        await m.edit(
          `email: ${item.email}\npassword: ${item.password}\nstatus: TAKEN by <@${user.id}>`
        );
      }

      await dm.send(
        `🎁 **Your MCFA:**\n📧 ${item.email}\n🔑 ${item.password}`
      );
    });

  } catch {
    return interaction.editReply("❌ Enable DMs & try again.");
  }
});

client.login(TOKEN);
