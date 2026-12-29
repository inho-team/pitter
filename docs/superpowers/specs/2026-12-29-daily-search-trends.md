# Daily search trends

The local server checks Google Trends’ unofficial daily RSS feed for video research. The 125 country codes in the protocol follow the measurements in issue #581 on 2026-12-28. Availability can change. Review country support periodically and after a country is rejected. Subregions are excluded. Country names use English and Korean region display names. The language is an editorial starting point.

All countries start off. Settings and the latest successful snapshot per country use the local settings key `pitter.trends`. Turning a country off aborts work, removes it from results and keeps its bounded cache for reuse. No browser connects to the RSS source. Requests send a country code with no cookies, credentials or redirect following. Data never initiates a bot turn, a news request, a video render or a trading action.

Every minute a single queue checks up to ten enabled countries, prioritizing the least recently attempted. Successful snapshots expire after 45 minutes by default (30–60 configurable). Requests have a ten-second deadline and start at least a second apart with jitter. A manual refresh bypasses freshness only, preserving a one-minute minimum and any cooldown. HTTP 400 stops polling that country. Other failures keep the last successful snapshot marked stale and delay retries by 2, 5, 15 and then 60 minutes, or longer when requested by the provider. Each half-open check allows one attempt. The server limits XML size to 256 KiB, keeps ten items and three links per item and accepts HTTP(S) article links without credentials.

Title matching uses NFKC and case folding with word boundaries. Explicit exclusions win. Market tags are estimates from titles, independent of video production and the trading engine. The feed is a daily snapshot of rising searches. Traffic bands are approximate. It provides neither a time series nor exact search volumes. Market cards describe lagging interest only and cannot initiate alerts, orders or trading signals.

Use `pitter trends list`, `pitter trends on KR US`, `pitter trends summary`, and `pitter trends off US` locally. The bundled `pitter-trends` guide describes filters and structured output.
