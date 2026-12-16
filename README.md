# Seasonal Canvas

**v0.4.0-beta.1**

Seasonal Canvas adds a full-viewport winter effect to a Home Assistant dashboard. Snow falls over the view while the dashboard controls remain clickable. Snow builds up along the bottom, and a shoveler clears it in two passes.

[Magyar telepítési útmutató](README-HU.md)

## Winter preview

**Fullscreen snowfall**

![Fullscreen snowfall](https://raw.githubusercontent.com/krizso/seasonal-canvas/main/screenshots/winter-snowfall.webp)

**Snow building up at the bottom of the dashboard**

![Snow building up at the bottom of the dashboard](https://raw.githubusercontent.com/krizso/seasonal-canvas/main/screenshots/winter-accumulation.webp)

**The shoveler clearing accumulated snow**

![The shoveler clearing accumulated snow](https://raw.githubusercontent.com/krizso/seasonal-canvas/main/screenshots/winter-shoveler.webp)

## Manual installation

1. Copy `dist/seasonal-canvas.js` from the ZIP to `/config/www/seasonal-canvas/seasonal-canvas.js` on your Home Assistant instance.
2. In **Settings → Dashboards → Resources**, register `/local/seasonal-canvas/seasonal-canvas.js?v=0.4.0-beta.1` as a **JavaScript module**. If Resources is hidden, enable Advanced Mode in your profile. When upgrading an earlier Seasonal Canvas demo, update its existing resource entry.
3. Reload the browser or reopen the Companion app. Add a manual card to the intended dashboard view and paste [examples/winter.yaml](examples/winter.yaml). Add one overlay card per view where you want the effect.

If you have just created the `www` directory, restart Home Assistant once before loading the module.

## Install from a linked repository

Once this project has its own public GitHub repository, add its URL under **Settings → Marketplace → Add from link**, then install Seasonal Canvas as a **Dashboard** item. This uses the same card YAML as manual installation. When switching to a repository-managed install, remove the manually added Seasonal Canvas module entry so there is just one resource for this card.

## Winter settings

The example randomly chooses each snowfall duration from 45–90 minutes and each pause from 60–180 minutes. The shoveler can clear accumulated snow every 60 minutes during snowfall and clears the remaining snow after the last flakes settle, before the pause begins. Each client runs its own cycle.

- Set `snowfall.mode` to `continuous` for ongoing snowfall.
- Set `snow_removal.interval_minutes` to control how often the shoveler can start during snowfall. With `0`, there is no timed gap when enough snow has collected.
- Set `snow_removal.speed` to adjust the shoveler's speed. The default is `1.0`.
- Set `debug: true` on the card to show on-screen diagnostics. The card respects the device's reduced-motion preference by default.

For a short cycle test, set `snowfall.duration_minutes` to `1` and `snowfall.pause_minutes` to `0.5`. The final passes start after the airborne flakes have settled.
