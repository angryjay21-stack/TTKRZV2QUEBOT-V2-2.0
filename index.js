const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionsBitField,
  ChannelType,
  SlashCommandBuilder,
  REST,
  Routes,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

require('dotenv').config();

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const PANEL_CHANNEL_ID = process.env.PANEL_CHANNEL_ID || '';
const MATCH_CATEGORY_ID = process.env.MATCH_CATEGORY_ID || '';
const MOD_ROLE_ID = process.env.MOD_ROLE_ID || '';
const KOS_ADMIN_ROLE_ID = process.env.KOS_ADMIN_ROLE_ID || '';
const WAR_ADMIN_ROLE_ID = process.env.WAR_ADMIN_ROLE_ID || '';
const LEADERBOARD_CHANNEL_ID = process.env.LEADERBOARD_CHANNEL_ID || '';
const RESULTS_CHANNEL_ID = process.env.RESULTS_CHANNEL_ID || '';

const ROLE_IDS = (process.env.ROLE_IDS || '')
  .split(',')
  .map((x) => x.trim())
  .filter(Boolean)
  .slice(0, 20);

const SET_AVATAR_ON_START = String(process.env.SET_AVATAR_ON_START || 'false').toLowerCase() === 'true';

if (!TOKEN) throw new Error('Missing DISCORD_TOKEN in Railway variables/.env');
if (!CLIENT_ID) console.warn('CLIENT_ID missing. Slash command registration will be skipped.');
if (!GUILD_ID) console.warn('GUILD_ID missing. Slash command registration will be skipped.');
if (!WAR_ADMIN_ROLE_ID) console.warn('WAR_ADMIN_ROLE_ID is empty. War Admin buttons will deny everyone until you add it.');
if (ROLE_IDS.length === 0) console.warn('ROLE_IDS is empty. Nobody will be able to enter matchmaking until you add role IDs.');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
  partials: [Partials.Channel],
});

const matchmakingLogoPath = './matchmakinglogo.png';
const avatarLogoPath = './TTKRZV2LOGO.png';

let activeMatch = null; // { roles: [roleId, roleId], channelId, mode }
let queue = []; // [{ roleId, mode }]

const fs = require('fs');
const STATS_FILE = './match-stats.json';
let stats = {};
try {
  if (fs.existsSync(STATS_FILE)) stats = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
} catch (err) {
  console.warn('Could not load match stats, starting fresh:', err.message);
  stats = {};
}

function saveStats() {
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2));
  } catch (err) {
    console.warn('Could not save match stats:', err.message);
  }
}

function getStats(roleId) {
  if (!stats[roleId]) stats[roleId] = { wins: 0, losses: 0 };
  return stats[roleId];
}

function allowedRoleIdsFor(member) {
  return ROLE_IDS.filter((roleId) => member.roles.cache.has(roleId));
}

function roleMention(roleId) {
  return `<@&${roleId}>`;
}

function modeLabel(mode) {
  const labels = {
    '3v3': '🔫3v3🔫',
    '4v4': '🔫4v4🔫',
    '5v5': '🔫5v5🔫',
  };
  return labels[mode] || mode;
}

function cleanName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'match';
}

function roleAlreadyBusy(roleId) {
  return activeMatch?.roles.includes(roleId) || queue.some((item) => item.roleId === roleId);
}

async function panelPayload() {
  const file = new AttachmentBuilder(matchmakingLogoPath, { name: 'matchmakinglogo.png' });

  const embed = new EmbedBuilder()
    .setTitle('Matchmaking')
    .setDescription('Queue up to be matched against another gang.\nWhen a match is found, a ticket will be created.')
    .setColor(0x00d9ff)
    .setThumbnail('attachment://matchmakinglogo.png')
    .setImage('attachment://matchmakinglogo.png');

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('mm_enter')
      .setLabel('Enter Matchmaking')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('mm_check')
      .setLabel('Check Queue')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('mm_leave')
      .setLabel('Leave Queue')
      .setStyle(ButtonStyle.Danger),
  );

  return { embeds: [embed], components: [row], files: [file] };
}

function modeDropdownPayload() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('mm_mode_select')
    .setPlaceholder('Choose matchmaking type')
    .addOptions(
      new StringSelectMenuOptionBuilder().setLabel('🔫3v3🔫').setValue('3v3').setDescription('Enter the 3v3 queue'),
      new StringSelectMenuOptionBuilder().setLabel('🔫4v4🔫').setValue('4v4').setDescription('Enter the 4v4 queue'),
      new StringSelectMenuOptionBuilder().setLabel('🔫5v5🔫').setValue('5v5').setDescription('Enter the 5v5 queue'),
    );

  const row = new ActionRowBuilder().addComponents(menu);
  return { content: 'Choose which matchmaking queue you want to enter:', components: [row], ephemeral: true };
}

async function registerCommands() {
  if (!CLIENT_ID || !GUILD_ID) return;

  const commands = [
    new SlashCommandBuilder()
      .setName('setup-matchmaking')
      .setDescription('Post the matchmaking panel in this channel.'),
    new SlashCommandBuilder()
      .setName('matchmaking-status')
      .setDescription('Show current active match and queue.'),
    new SlashCommandBuilder()
      .setName('end-match')
      .setDescription('End the active match and open the next queued match.'),
    new SlashCommandBuilder()
      .setName('leaderboard')
      .setDescription('War Admin only: submit the match score for this ticket.'),
  ].map((c) => c.toJSON());

  const rest = new REST({ version: '10' }).setToken(TOKEN);
  await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
  console.log('Slash commands registered.');
}

function memberCanManage(interaction) {
  if (interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) return true;
  if (MOD_ROLE_ID && interaction.member.roles.cache.has(MOD_ROLE_ID)) return true;
  return false;
}

function memberCanWarAdmin(interaction) {
  return Boolean(WAR_ADMIN_ROLE_ID && interaction.member.roles.cache.has(WAR_ADMIN_ROLE_ID));
}

function adminMentionText() {
  const mentions = [];
  if (KOS_ADMIN_ROLE_ID) mentions.push(roleMention(KOS_ADMIN_ROLE_ID));
  if (WAR_ADMIN_ROLE_ID && WAR_ADMIN_ROLE_ID !== KOS_ADMIN_ROLE_ID) mentions.push(roleMention(WAR_ADMIN_ROLE_ID));
  return mentions.join(' ');
}

function matchButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('mm_accept_match')
      .setLabel('ACCEPT TICKET')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('mm_end_match')
      .setLabel('END TICKET')
      .setStyle(ButtonStyle.Danger),
  );
}

async function createMatchChannel(guild, roleAId, roleBId, mode) {
  const roleA = await guild.roles.fetch(roleAId).catch(() => null);
  const roleB = await guild.roles.fetch(roleBId).catch(() => null);

  const name = `${cleanName(roleA?.name || roleAId)}-vs-${cleanName(roleB?.name || roleBId)}-${mode}`;

  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
    {
      id: roleAId,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
      ],
    },
    {
      id: roleBId,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
      ],
    },
    {
      id: client.user.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ManageChannels,
        PermissionsBitField.Flags.ReadMessageHistory,
      ],
    },
  ];

  if (KOS_ADMIN_ROLE_ID) {
    overwrites.push({
      id: KOS_ADMIN_ROLE_ID,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
      ],
    });
  }

  if (WAR_ADMIN_ROLE_ID && WAR_ADMIN_ROLE_ID !== KOS_ADMIN_ROLE_ID) {
    overwrites.push({
      id: WAR_ADMIN_ROLE_ID,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
      ],
    });
  }

  const channel = await guild.channels.create({
    name,
    type: ChannelType.GuildText,
    parent: MATCH_CATEGORY_ID || null,
    permissionOverwrites: overwrites,
    reason: 'Faction matchmaking match created',
  });

  const adminMentions = adminMentionText();
  const embed = new EmbedBuilder()
    .setTitle('🔫 MATCH FOUND 🔫')
    .setDescription(
      `${roleMention(roleAId)} **VS** ${roleMention(roleBId)}\n` +
      `**Type:** ${modeLabel(mode)}\n\n` +
      `Only the War Admin role can press **ACCEPT TICKET**, **END TICKET**, or use **/leaderboard**.\n` +
      `Use this channel to arrange your match.`
    )
    .setColor(0x00d9ff);

  await channel.send({
    content: `${roleMention(roleAId)} ${roleMention(roleBId)}${adminMentions ? ` ${adminMentions}` : ''}\n🔫 MATCH FOUND 🔫`,
    embeds: [embed],
    components: [matchButtons()],
  });

  activeMatch = { roles: [roleAId, roleBId], channelId: channel.id, mode };
  return channel;
}

async function startNextMatchIfPossible(guild) {
  if (activeMatch || queue.length < 2) return null;

  for (let i = 0; i < queue.length; i++) {
    for (let j = i + 1; j < queue.length; j++) {
      if (queue[i].mode === queue[j].mode) {
        const first = queue.splice(j, 1)[0];
        const second = queue.splice(i, 1)[0];
        return createMatchChannel(guild, second.roleId, first.roleId, second.mode);
      }
    }
  }

  return null;
}

async function queueStatus() {
  const lines = [];

  if (activeMatch) {
    lines.push(`**Current match:** ${roleMention(activeMatch.roles[0])} VS ${roleMention(activeMatch.roles[1])}`);
    lines.push(`**Type:** ${modeLabel(activeMatch.mode)}`);
    lines.push(`**Match channel:** <#${activeMatch.channelId}>`);
  } else {
    lines.push('**Current match:** No active match.');
  }

  if (queue.length === 0) {
    lines.push('\n**Queue:** Empty.');
  } else {
    lines.push('\n**Queue:**');
    const used = new Set();
    let number = 1;

    for (let i = 0; i < queue.length; i++) {
      if (used.has(i)) continue;
      const item = queue[i];
      let pairIndex = -1;

      for (let j = i + 1; j < queue.length; j++) {
        if (!used.has(j) && queue[j].mode === item.mode) {
          pairIndex = j;
          break;
        }
      }

      if (pairIndex !== -1) {
        used.add(i);
        used.add(pairIndex);
        lines.push(`${number}. ${roleMention(item.roleId)} VS ${roleMention(queue[pairIndex].roleId)} — ${modeLabel(item.mode)}`);
      } else {
        used.add(i);
        lines.push(`${number}. ${roleMention(item.roleId)} waiting for opponent — ${modeLabel(item.mode)}`);
      }
      number++;
    }
  }

  const embed = new EmbedBuilder()
    .setTitle('Factions Queue')
    .setDescription(lines.join('\n'))
    .setColor(0x00d9ff)
    .setThumbnail('attachment://matchmakinglogo.png');

  const file = new AttachmentBuilder(matchmakingLogoPath, { name: 'matchmakinglogo.png' });
  return { embeds: [embed], files: [file], ephemeral: true };
}

async function leaveMatchmaking(interaction, roleId) {
  const guild = interaction.guild;

  const queuedIndex = queue.findIndex((item) => item.roleId === roleId);
  if (queuedIndex !== -1) {
    const removed = queue.splice(queuedIndex, 1)[0];
    await interaction.reply({ content: `✅ ${roleMention(roleId)} left the ${modeLabel(removed.mode)} queue.`, ephemeral: true });
    return;
  }

  if (activeMatch?.roles.includes(roleId)) {
    const match = activeMatch;
    const otherRoleId = match.roles.find((id) => id !== roleId);
    const channel = await guild.channels.fetch(match.channelId).catch(() => null);
    activeMatch = null;

    if (channel) {
      const admins = adminMentionText();
      await channel.send(
        `⚠️ ${roleMention(roleId)} left the matchmaking.\n` +
        `${roleMention(otherRoleId)}${admins ? ` ${admins}` : ''}\n` +
        `This ticket will be deleted in 15 seconds.`
      );

      setTimeout(async () => {
        const freshChannel = await guild.channels.fetch(match.channelId).catch(() => null);
        if (freshChannel) await freshChannel.delete('Faction left matchmaking').catch(() => null);
        await startNextMatchIfPossible(guild).catch((err) => console.error('Could not start next match:', err));
      }, 15000);
    } else {
      await startNextMatchIfPossible(guild);
    }

    await interaction.reply({ content: `✅ ${roleMention(roleId)} left the active match.`, ephemeral: true });
    return;
  }

  await interaction.reply({ content: '❌ Your faction is not in matchmaking or the queue.', ephemeral: true });
}

async function enterQueue(interaction, mode) {
  const usableRoles = allowedRoleIdsFor(interaction.member);
  if (usableRoles.length === 0) {
    return interaction.reply({ content: '❌ You do not have an allowed faction role for matchmaking.', ephemeral: true });
  }

  const roleId = usableRoles[0];

  if (roleAlreadyBusy(roleId)) {
    return interaction.reply({ content: `❌ ${roleMention(roleId)} is already in matchmaking or the queue.`, ephemeral: true });
  }

  queue.push({ roleId, mode });

  const channel = await startNextMatchIfPossible(interaction.guild);
  if (channel) {
    return interaction.reply({
      content: `✅ Match found: ${roleMention(activeMatch.roles[0])} VS ${roleMention(activeMatch.roles[1])} — ${modeLabel(mode)}. Channel: ${channel}`,
      ephemeral: true,
    });
  }

  return interaction.reply({ content: `✅ ${roleMention(roleId)} joined the ${modeLabel(mode)} queue.`, ephemeral: true });
}


function scoreModal(match) {
  const modal = new ModalBuilder()
    .setCustomId(`mm_score_${match.channelId}`)
    .setTitle('Submit Match Score');

  const team1 = new TextInputBuilder()
    .setCustomId('team1_score')
    .setLabel(`Team 1 score (${match.roles[0]})`)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setPlaceholder('Example: 5');

  const team2 = new TextInputBuilder()
    .setCustomId('team2_score')
    .setLabel(`Team 2 score (${match.roles[1]})`)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setPlaceholder('Example: 2');

  modal.addComponents(
    new ActionRowBuilder().addComponents(team1),
    new ActionRowBuilder().addComponents(team2),
  );

  return modal;
}

function resultLine(winnerId, loserId, winnerScore, loserScore, winnerStats, loserStats) {
  const gap = Math.abs(winnerScore - loserScore);
  const closeLines = [
    `${roleMention(winnerId)} just scraped the win over ${roleMention(loserId)}.`,
    `${roleMention(winnerId)} barely took the dub over ${roleMention(loserId)}.`,
    `${roleMention(winnerId)} clutched up against ${roleMention(loserId)}.`,
  ];
  const normalLines = [
    `${roleMention(winnerId)} beat ${roleMention(loserId)} with a clean ${winnerScore}-${loserScore} scoreline.`,
    `${roleMention(winnerId)} took the win over ${roleMention(loserId)} ${winnerScore}-${loserScore}.`,
    `${roleMention(winnerId)} handled business against ${roleMention(loserId)}.`,
  ];
  const stompLines = [
    `${roleMention(winnerId)} dominated ${roleMention(loserId)} ${winnerScore}-${loserScore}.`,
    `${roleMention(winnerId)} made a statement win over ${roleMention(loserId)}.`,
    `${roleMention(winnerId)} crushed ${roleMention(loserId)} with a huge gap.`,
  ];

  const pool = gap <= 1 ? closeLines : gap >= 4 ? stompLines : normalLines;
  const intro = pool[Math.floor(Math.random() * pool.length)];

  return `${intro}\n\n` +
    `${roleMention(winnerId)} record: **${winnerStats.wins}W - ${winnerStats.losses}L**\n` +
    `${roleMention(loserId)} record: **${loserStats.wins}W - ${loserStats.losses}L**`;
}

async function submitScore(interaction, match, team1Score, team2Score) {
  if (team1Score === team2Score) {
    return interaction.reply({ content: '❌ Scores cannot be tied. Enter a winner and loser.', ephemeral: true });
  }

  const [team1Id, team2Id] = match.roles;
  const winnerId = team1Score > team2Score ? team1Id : team2Id;
  const loserId = team1Score > team2Score ? team2Id : team1Id;
  const winnerScore = Math.max(team1Score, team2Score);
  const loserScore = Math.min(team1Score, team2Score);

  const winnerStats = getStats(winnerId);
  const loserStats = getStats(loserId);
  winnerStats.wins += 1;
  loserStats.losses += 1;
  saveStats();

  const file1 = new AttachmentBuilder(matchmakingLogoPath, { name: 'matchmakinglogo.png' });

  const leaderboardEmbed = new EmbedBuilder()
    .setTitle('🏆 Match Leaderboard')
    .setDescription(
      `${roleMention(winnerId)} beat ${roleMention(loserId)} **${winnerScore}-${loserScore}**\n\n` +
      `${roleMention(winnerId)} **WINNERS**\n` +
      `${roleMention(loserId)} **LOSERS**`
    )
    .setColor(0x00d9ff)
    .setThumbnail('attachment://matchmakinglogo.png');

  const resultsEmbed = new EmbedBuilder()
    .setTitle('📊 Match Results')
    .setDescription(resultLine(winnerId, loserId, winnerScore, loserScore, winnerStats, loserStats))
    .setColor(0x00d9ff)
    .setThumbnail('attachment://matchmakinglogo.png');

  if (LEADERBOARD_CHANNEL_ID) {
    const leaderboardChannel = await interaction.guild.channels.fetch(LEADERBOARD_CHANNEL_ID).catch(() => null);
    if (leaderboardChannel) {
      await leaderboardChannel.send({
        content: `${roleMention(winnerId)} ${roleMention(loserId)}`,
        embeds: [leaderboardEmbed],
        files: [file1],
      });
    }
  }

  if (RESULTS_CHANNEL_ID) {
    const resultsChannel = await interaction.guild.channels.fetch(RESULTS_CHANNEL_ID).catch(() => null);
    if (resultsChannel) {
      const file2 = new AttachmentBuilder(matchmakingLogoPath, { name: 'matchmakinglogo.png' });
      await resultsChannel.send({
        content: `${roleMention(winnerId)} ${roleMention(loserId)}`,
        embeds: [resultsEmbed],
        files: [file2],
      });
    }
  }

  return interaction.reply({ content: `✅ Score submitted: ${roleMention(winnerId)} beat ${roleMention(loserId)} ${winnerScore}-${loserScore}.`, ephemeral: true });
}

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);

  if (SET_AVATAR_ON_START) {
    await client.user.setAvatar(avatarLogoPath).catch((err) => {
      console.warn('Could not set bot avatar:', err.message);
    });
  }

  await registerCommands().catch((err) => console.error('Command registration failed:', err));

  if (PANEL_CHANNEL_ID) {
    const channel = await client.channels.fetch(PANEL_CHANNEL_ID).catch(() => null);
    if (channel) {
      await channel.send(await panelPayload()).catch((err) => console.error('Could not send panel:', err));
    }
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith('mm_score_')) {
        if (!memberCanWarAdmin(interaction)) {
          return interaction.reply({ content: '❌ Only the War Admin role can submit match scores.', ephemeral: true });
        }

        const channelId = interaction.customId.replace('mm_score_', '');
        if (!activeMatch || activeMatch.channelId !== channelId || interaction.channelId !== channelId) {
          return interaction.reply({ content: '❌ This is not the active matchmaking ticket anymore.', ephemeral: true });
        }

        const team1Score = Number.parseInt(interaction.fields.getTextInputValue('team1_score'), 10);
        const team2Score = Number.parseInt(interaction.fields.getTextInputValue('team2_score'), 10);

        if (!Number.isInteger(team1Score) || !Number.isInteger(team2Score) || team1Score < 0 || team2Score < 0) {
          return interaction.reply({ content: '❌ Scores must be whole numbers like 5 and 2.', ephemeral: true });
        }

        return submitScore(interaction, activeMatch, team1Score, team2Score);
      }
      return;
    }

    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'setup-matchmaking') {
        if (!memberCanManage(interaction)) {
          return interaction.reply({ content: '❌ You do not have permission to set this up.', ephemeral: true });
        }
        return interaction.reply(await panelPayload());
      }

      if (interaction.commandName === 'matchmaking-status') {
        return interaction.reply(await queueStatus());
      }

      if (interaction.commandName === 'leaderboard') {
        if (!memberCanWarAdmin(interaction)) {
          return interaction.reply({ content: '❌ Only the War Admin role can use /leaderboard.', ephemeral: true });
        }

        if (!activeMatch || activeMatch.channelId !== interaction.channelId) {
          return interaction.reply({ content: '❌ Use this inside the active matchmaking ticket channel.', ephemeral: true });
        }

        return interaction.showModal(scoreModal(activeMatch));
      }

      if (interaction.commandName === 'end-match') {
        if (!memberCanManage(interaction)) {
          return interaction.reply({ content: '❌ You do not have permission to end matches.', ephemeral: true });
        }

        if (!activeMatch) {
          return interaction.reply({ content: 'There is no active match.', ephemeral: true });
        }

        const oldChannelId = activeMatch.channelId;
        activeMatch = null;
        await interaction.reply({ content: `✅ Ended active match in <#${oldChannelId}>.`, ephemeral: true });
        await startNextMatchIfPossible(interaction.guild);
        return;
      }
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === 'mm_mode_select') {
        return enterQueue(interaction, interaction.values[0]);
      }
      return;
    }

    if (!interaction.isButton()) return;

    if (interaction.customId === 'mm_accept_match') {
      if (!memberCanWarAdmin(interaction)) {
        return interaction.reply({ content: '❌ Only the War Admin role can accept matchmaking.', ephemeral: true });
      }
      return interaction.reply({ content: '✅ War admin accepted matchmaking.' });
    }

    if (interaction.customId === 'mm_end_match') {
      if (!memberCanWarAdmin(interaction)) {
        return interaction.reply({ content: '❌ Only the War Admin role can end matchmaking.', ephemeral: true });
      }

      const channelId = interaction.channelId;
      if (activeMatch?.channelId === channelId) {
        activeMatch = null;
      }

      await interaction.reply({ content: '🛑 Matchmaking was ended. This channel will be deleted in 30 seconds.' });

      setTimeout(async () => {
        const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
        if (channel) await channel.delete('Matchmaking ended by War Admin').catch(() => null);
        await startNextMatchIfPossible(interaction.guild).catch((err) => console.error('Could not start next match:', err));
      }, 30000);
      return;
    }

    if (interaction.customId === 'mm_check') {
      return interaction.reply(await queueStatus());
    }

    if (!['mm_enter', 'mm_leave'].includes(interaction.customId)) return;

    const usableRoles = allowedRoleIdsFor(interaction.member);
    if (usableRoles.length === 0) {
      return interaction.reply({ content: '❌ You do not have an allowed faction role for matchmaking.', ephemeral: true });
    }

    const roleId = usableRoles[0];

    if (interaction.customId === 'mm_leave') {
      return leaveMatchmaking(interaction, roleId);
    }

    if (interaction.customId === 'mm_enter') {
      if (roleAlreadyBusy(roleId)) {
        return interaction.reply({ content: `❌ ${roleMention(roleId)} is already in matchmaking or the queue.`, ephemeral: true });
      }
      return interaction.reply(modeDropdownPayload());
    }
  } catch (err) {
    console.error(err);
    const payload = { content: '❌ Something went wrong. Check the Railway logs.', ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => null);
    else await interaction.reply(payload).catch(() => null);
  }
});

client.login(TOKEN);
