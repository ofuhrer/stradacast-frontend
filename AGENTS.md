# StradaCast viewer

Read README.md for standalone and feed formats. The app must work in the browser
without Python, a running backend or access to private datasets. Use Node 26,
`npm ci`, `npm run build` and `npm test`. For publisher changes also run
`sh tests/offline.sh /path/to/built/stradacast` as documented.

Preserve quality masks, valid counts, run identity, attribution and the distinction
between analysis and forecasts. Use synthetic weather for public fixtures. Keep
production feeds, internal paths and credentials out of Git. Read sibling instructions
before making any coordinated change to the publication contract.
