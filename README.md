# Userscripts

Personal collection of browser userscripts.

## AI-assisted

Every script here is written with AI assistance: the code is generated or drafted by a language model (LLM) and reviewed before use. Treat this repo as personal tooling, not a supported product. Read a script before installing it, and use it at your own risk.

## Under active development

This repository is under active change. Features, menus, settings, storage keys, and script names may be modified, merged, or removed at any time without prior notice. Expect breaking changes between updates.

## Scripts

### YouTube

| Name | What it does | Link |
| --- | --- | :---: |
| YouTube: Custom Collection | Collection of all six YouTube modules (`General Custom`, `Playback Custom`, `Playlist Tools`, `Quiet Page`, `Shorts Custom`, `Video Filter`), bundled into one install with sub-section settings, JSON backup, diagnostics, and reapply tools. | [Install](https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-custom-collection.user.js) · [Script](https://github.com/Afadfath03/Userscript/blob/main/scripts/youtube/youtube-custom-collection.user.js) |
| YouTube: Dismiss Search Suggestions | Dismisses stuck search suggestion dropdowns after submitting a search, navigating to results, or clicking outside/pressing Escape on YouTube. | [Install](https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-dismiss-search-suggestions.user.js) · [Script](https://github.com/Afadfath03/Userscript/blob/main/scripts/youtube/youtube-dismiss-search-suggestions.user.js) |
| YouTube: Timer Tamer | Lines the page's timers up on a shared 25 ms grid while a video plays, so they wake the page together instead of one by one. Install it alone: a second timer tamer would stack its delay on top of this one. | [Install](https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-timer-tamer.user.js) · [Script](https://github.com/Afadfath03/Userscript/blob/main/scripts/youtube/youtube-timer-tamer.user.js) |

### YouTube Music

| Name | What it does | Link |
| --- | --- | :---: |
| YouTube Music: Custom Collection | Collection of all four YouTube Music features (`Prefer Song`, `Quiet Page`, `Dismiss Paused Prompt`, `Skip by Keyword`), bundled into one install with per-feature settings, JSON backup, and diagnostics. | [Install](https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube-music/youtube-music-custom-collection.user.js) · [Script](https://github.com/Afadfath03/Userscript/blob/main/scripts/youtube-music/youtube-music-custom-collection.user.js) |

Note: Earlier single-purpose standalone scripts were consolidated into `YouTube: Custom Collection` and `YouTube Music: Custom Collection` so all features stay in sync without duplicated installs.

The **Install** links point at the raw `.user.js`; most userscript managers (Tampermonkey, Violentmonkey, ScriptCat, Safari Userscripts) pick it up and offer to install. The **Script** links open the source on GitHub.

## Preview

`preview/` holds an interactive preview page ([preview/index.html](preview/index.html)) that loads all 4 scripts directly from `scripts/`, along with captured UI screenshots in `preview/screenshots/`.

- Open [preview/index.html](preview/index.html) directly in a browser (or over a local HTTP server) to try every script's menu commands, settings panels, dark/light themes, and live stages.
- Regenerate all screenshots with Playwright:

```bash
node preview/capture.mjs
```

Screenshots are captured up to 4 at a time; `PREVIEW_JOBS=1` captures them one by one.

## Tests

The suites in `tests/` drive headless Chromium through Playwright:

```bash
node tests/run.mjs
```

Up to 4 suites run at once; `TEST_JOBS=1` runs them one by one.

Playwright is resolved from the repo if present, otherwise from the global npm root, so no `package.json` or build step is involved. Each suite starts its own local HTTP fixture and loads the script under test into it.

## Install

Click **Install** in the tables above. To add a script by hand:

1. Install a userscript manager, for example [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open its dashboard and create a new script.
3. Paste the contents of a `.user.js` file from this repo, replacing the template.
4. Save, then reload the target site.

## Conventions

File naming, script structure and commit rules: see [CONVENTIONS.md](CONVENTIONS.md).

## License

MIT. See [LICENSE](LICENSE).

Copyright (c) 2026 Afadfath03
