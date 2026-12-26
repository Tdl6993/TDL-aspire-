# @tdl/brain-search

Local search UI for TDL Brain. Ranking, audience filtering, and live-lookup decisions come from `@tdl/brain-core`.

Do not deploy this app. It is a private/team demo over fictional fixtures.

## Run

```bash
npm run build
npm run search
```

Open `http://127.0.0.1:8790` and search for `mulch depth` or `rain-day notice`.

Team callers never receive owner-only hits. The API defaults to `caller=team`.
