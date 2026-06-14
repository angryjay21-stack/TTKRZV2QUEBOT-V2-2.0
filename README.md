# TTKRZ V2 Matchmaking Bot

Flat Railway/GitHub-ready Discord bot. No nested folders.

## Added features

- Enter Matchmaking now opens a dropdown:
  - 🔫3v3🔫
  - 🔫4v4🔫
  - 🔫5v5🔫
- Matches only pair teams from the same dropdown type.
- Match tickets ping both faction roles, the KOS Admin role, and the War Admin role.
- Ticket message says 🔫 MATCH FOUND 🔫.
- Ticket buttons:
  - ACCEPT TICKET
  - END TICKET
- Only the role in `WAR_ADMIN_ROLE_ID` can accept/end the ticket buttons and use `/leaderboard`.
- If a faction leaves an active match, the ticket pings the other faction and War/KOS admin, then deletes after 15 seconds.
- If a faction leaves the queue before being matched, it frees their queue spot.
- `/leaderboard` opens a score menu inside the active ticket for War Admins.
- Submitted scores post to your leaderboard channel and results channel.
- Team win/loss records are saved in `match-stats.json`.

## Railway variables

```env
DISCORD_TOKEN=your_bot_token
CLIENT_ID=your_bot_client_id
GUILD_ID=your_server_id
PANEL_CHANNEL_ID=channel_to_post_panel
MATCH_CATEGORY_ID=category_for_match_tickets
MOD_ROLE_ID=staff_role_allowed_to_setup_panel
KOS_ADMIN_ROLE_ID=kos_admin_role_id
WAR_ADMIN_ROLE_ID=war_admin_role_id
LEADERBOARD_CHANNEL_ID=leaderboard_channel_id
RESULTS_CHANNEL_ID=results_channel_id
ROLE_IDS=faction_role_1,faction_role_2,faction_role_3
SET_AVATAR_ON_START=false
```

`ROLE_IDS` can contain up to 20 faction role IDs, separated by commas.

## Setup

1. Upload these files directly to a GitHub repo.
2. Connect the repo to Railway.
3. Add the Railway variables above.
4. Enable **Server Members Intent** in the Discord Developer Portal.
5. Invite the bot with:
   - Send Messages
   - Embed Links
   - Attach Files
   - Manage Channels
   - Read Message History
6. Use `/setup-matchmaking` in the panel channel, or set `PANEL_CHANNEL_ID`.
