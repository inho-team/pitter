# Attribution notice

The accessibility checks run [axe-core](https://github.com/dequelabs/axe-core) 4.14.1 by Deque Systems, Inc. under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). It is an unmodified npm dependency that only the QA runs use. No Pitter app or installer contains it, and this repository holds no copy of its code.

The weekly stress runs use four more unmodified npm dependencies. No Pitter app or installer contains them, and this repository holds no copy of their code.

- [fast-check](https://github.com/dubzzz/fast-check) 5.0.1 by Nicolas Dubien, under the MIT License
- [gremlins.js](https://github.com/marmelab/gremlins.js) 2.2.0 by marmelab, under the MIT License
- [web-vitals](https://github.com/GoogleChrome/web-vitals) 6.2.3 by Google LLC, under the Apache License 2.0
- [Lighthouse CI](https://github.com/GoogleChrome/lighthouse-ci) 0.18.0 by Google LLC, under the Apache License 2.0

The Maestro import reads reports with [@xmldom/xmldom](https://github.com/xmldom/xmldom) 0.9.12 under the [MIT License](https://github.com/xmldom/xmldom/blob/0.9.12/LICENSE). It is an unmodified npm dependency that only the import uses.

[Maestro](https://github.com/mobile-dev-inc/Maestro) (Apache License 2.0), PostHog and OpenReplay are not dependencies. This repository holds none of their code and only reads files that they export.
