# Third-party licences

The Forgeout CLI bundle (`dist/forgeout.mjs`) includes the following third-party code and data.

## js-sha3 0.13.0

Licence: MIT. Copyright 2015-2026 Chen, Yi-Cyuan. Full text:

```
Copyright 2015-2026 Chen, Yi-Cyuan

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## FabX task data (dist/data/tasks.json)

`dist/data/tasks.json` is a snapshot of the FabX Proof-of-Design task bank, taken for the offline
`export-silicon <task-id>` command. It holds 22 task records (`id`, `name`, `nIn`, `nOut`, `Cref`,
`netlistHex`, `vectors`) plus a `_comment` and `_sourceUrl`, as recorded in the file.

- Source: FabX, `https://api.fabx.tech/v1/pod/tasks/{id}/vectors?chainId=196` (the `_sourceUrl` in the file), captured 2026-10-18.
- Licence: **not found.** The Forgeout repository and its docs state no licence or terms for FabX
  data, and FabX's terms were not checked. Confirm the licence before redistributing this file.
