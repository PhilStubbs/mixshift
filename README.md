# MixShift

A custom Spotify DJ for iPhone that runs as a web page. It plays genre blocks: 4 to 5 songs from one "vibe bucket", then it moves on to another bucket picked at random (never the same one twice in a row). It always picks the uncensored version and never plays the same song twice in one day.

The whole app is the single file `index.html`. It has no server and no build step. Everything it remembers is kept in the phone's browser storage.

## Setup (once)

1. In the [Spotify developer dashboard](https://developer.spotify.com/dashboard), open the MixShift app.
   - Under Redirect URIs, add the GitHub Pages address exactly as the Setup tab shows it, for example `https://philstubbs.github.io/mixshift/`.
   - Under User Management, add both Spotify accounts. Development Mode only plays for people on this list.
2. Open the page in Safari, go to Setup, paste the Client ID, then tap Save & Connect.
3. In Safari, tap Share, then Add to Home Screen.

The Client ID is not a password. It is designed to be public (PKCE, no client secret). It is typed in on each phone and is not kept in this repo.

## How it picks songs

- **Discovery:** Deezer's free public API (`/artist/{id}/related` and `/artist/{id}/top`), starting from the bucket's seed artists. No key or account needed. Deezer sends no CORS headers, so it is called with JSONP. Spotify removed its own recommendations and related-artists for new apps, and Last.fm now requires a paid Pro subscription for API keys.
- **Matching:** Spotify `/v1/search` with `limit=10`, keeping only results by the same artist and with the same song title.
- **Uncensored rule:** when several versions of the same song come back, the `explicit: true` version wins.
- **Playback:** the first song starts with `PUT /me/player/play`. After that the app keeps a few songs queued ahead with `POST /me/player/queue`, so playback carries on while the phone is locked.
- **No repeats:** a "played today" log, plus `GET /me/player/recently-played`, so songs played today on CarPlay or the shop speakers count as well. The log resets at midnight.

## Seed songs

A bucket can also have seed songs, written as `Song - Artist` and separated by `;`, for example `Plush - Stone Temple Pilots`. Use one when you only like one song by an artist.

- The song itself plays in about half the blocks of its bucket. Like every song, it plays at most once a day.
- It also steers the bucket toward artists Deezer lists as related to that artist.
- That artist's other songs never play, unless you also list the artist under Seed artists.
- A bucket can have only seed songs and no seed artists.

## Covers buckets

Tick **🎤 Covers bucket** when adding or editing a bucket. It then plays only covers, from all genres:

- Songs from public cover playlists on Deezer ("rock covers", "acoustic covers", "punk covers" and so on, a random one each time).
- The top songs of its artists. List covers acts here, such as Postmodern Jukebox or Me First and the Gimme Gimmes.
- Its seed songs, for single covers you love (for example `Hurt - Johnny Cash`).

It skips the similar-artist step, so it doesn't drift into originals. Seeds are optional. Ban any song that turns out not to be a cover.

## Buttons

- **Like:** saves the song to your Spotify library and makes that artist come up more often in its bucket.
- **Pin:** keeps that exact song in its bucket. It plays once per block of that bucket, but not twice in the same day.
- **Ban:** never plays the song again, in any version, and skips it right away.
- **Shift Genre Now:** ends the block early. Spotify has no way to remove queued songs, so the ones already queued from the old bucket are skipped automatically when they come up.

## Run on hq (optional)

By default the queue is only refilled while MixShift is open on the phone. A small helper program, `agent/mixshift-agent.js`, can run on an always-on home server (hq) instead. It keeps the queue full with the phone locked, off or somewhere else, and the app becomes the remote.

- It runs the same song-picking code as the app, read from the live `index.html`, so it behaves the same.
- The phone reaches it over Tailscale only. Nothing is open to the internet.
- In Setup → Run on hq, enter the hq address and tap **Connect hq to Spotify**. hq gets its own Spotify session for your account. It never sees your password, and you can remove it in Spotify's Manage apps or with **Disconnect hq**.
- Turn **Run the mix on hq** off to go back to the phone running the mix.
- **Take over when Spotify starts** (on by default): when CarPlay, Alexa or a speaker starts Spotify after a break of 20+ minutes, hq swaps whatever song it plays (CarPlay often picks an old album or a random song) for a fresh mix on that device. Podcasts are left alone. To play an album, start it again after the swap: hq leaves it alone until the next break. No web page and no Tailscale on the phone needed.
- **Quiet hours** (10 PM to 6 AM by default, hq's clock): hq doesn't check Spotify at all, so it doesn't top up or take over then. Otherwise it checks every 8 seconds while playing and every 15 while idle.

## Starting a mix

You don't need to start a song in Spotify first.

- **Start Mix** looks for a Spotify device in this order: whatever is active, then the one picked under "Play on", then the last device MixShift played on.
- If none is ready, it opens the Spotify app to wake it up. Tap "◀ MixShift" at the top-left to come back, and the mix starts on the phone by itself.
- **Auto-start** (Setup, on by default): opening MixShift starts the mix when nothing is playing and a device is ready. It leaves a song that is playing alone, and it leaves a pause you made in MixShift in the last 30 minutes alone.

## Profiles

Each phone keeps its own data. The Me / Her switcher at the top is for sharing one device: each profile has its own Spotify login, buckets, likes, pins, bans and history.

## Limits

- The queue is only refilled while MixShift is open. With the default of 4 songs queued, the phone can stay locked for about 15 minutes before playback runs out of MixShift songs. Raise "Songs to keep queued ahead" in Setup for longer.
- Alexa speakers only show in the device list after Spotify has been played on them recently ("Alexa, play Spotify on Shop").
- Safari can clear website data on its own. Use Setup, then Save backup, now and then.
