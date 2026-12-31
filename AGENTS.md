# StradaCast viewer

Read README.md for standalone and feed formats. The app must work in the browser
without Python, a running backend or access to private datasets. Use Node 26,
`npm ci`, `npm run build` and `npm test`. For publisher changes also run
`sh tests/offline.sh /path/to/built/stradacast` as documented.

Preserve quality masks, valid counts, run identity, attribution and the distinction
between analysis and forecasts. Use synthetic weather for public fixtures. Keep
production feeds, internal paths and credentials out of Git. Read sibling instructions
before making any coordinated change to the publication contract.

## Fast development on main

No forecasters or external users currently depend on a stable interface.
Personal deployment by the maintainer does not change this policy. Revisit it
when the maintainer identifies a forecaster or external consumer who needs stability.

- Land small, tested fixes, improvements and breaking changes on main promptly.
  No deprecation window or major release is required. Remove obsolete interfaces,
  flags, fallbacks and their tests when replacing them. Prefer one current path.
- Keep the workflow, verification and frontend on the latest StradaCast core.
  With each core change, exercise all three against the candidate. At release,
  pin the same tagged commit in both Python lockfiles and refresh the viewer
  exporter, examples and integration tests. Avoid floating dependencies.
  Keep historical verification campaigns pinned to their original builds.
- Update affected clients, tests, examples and documentation together.
  Record breaking changes and how to regenerate affected data. Version changed
  formats and reject incompatible inputs clearly. Preserve tags and research evidence.
- Keep scientific checks, provenance and private data boundaries intact. Merging
  a change does not establish forecast skill or authorize publication or deployment.
