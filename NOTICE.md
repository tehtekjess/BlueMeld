# Third-party notices

BlueMeld includes material from the projects below, each under its own terms. [LICENSE.md](LICENSE.md) covers the rest of BlueMeld.

## MITRE ATT&CK®

`backend/bluemeld/seed/attack_bundled.py` holds a subset of Enterprise ATT&CK: the tactics with their descriptions, about 150 techniques with their IDs and names, and the full descriptions of the techniques the demo uses. Each technique carries a link to its page on <https://attack.mitre.org>.

© 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation.

ATT&CK® is a registered trademark of The MITRE Corporation. Its terms of use are at <https://attack.mitre.org/resources/legal-and-branding/terms-of-use/>.

## SecLists

`backend/bluemeld/core/common_passwords.txt` is derived from SecLists (<https://github.com/danielmiessler/SecLists>), file `Passwords/Common-Credentials/xato-net-10-million-passwords-1000000.txt`, under the MIT License:

```text
MIT License

Copyright (c) 2018 Daniel Miessler

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Lucide

`frontend/src/shared/map/deviceIcons.ts` holds the drawings of some Lucide icons (<https://lucide.dev>), taken from `lucide-react` 0.577.0, so that the network map and the standalone replay player can draw them without React. The replay player, with these drawings, is copied into every exported replay page and close-out package. Lucide is under the ISC License, with portions from Feather under the MIT License:

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2026 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2026.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The MIT License (MIT) (for portions derived from Feather)

Copyright (c) 2013-2026 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Dependencies

BlueMeld's dependencies are not in this repository. They are installed from PyPI and npm, and each comes under its own license. Three of the backend's are under the GNU LGPL 3.0: `fpdf2`, `psycopg` and `psycopg-binary` (which bundles libpq and OpenSSL). `certifi` is under the Mozilla Public License 2.0. Anyone who distributes a built image or package that includes them must meet those licenses' terms for them. In the image, each Python package's license and notice files are installed with it. The browser app and the replay player bundle some npm packages (React, d3, TanStack Query, Lucide and others): the build writes each one's license to `third-party-licenses.txt` beside the app, which the server gives at `/third-party-licenses.txt`, and puts the d3 packages' licenses at the top of the replay player, so they go with every exported replay.
