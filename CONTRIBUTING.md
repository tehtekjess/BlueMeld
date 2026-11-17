# Contributing to BlueMeld

Anyone can contribute: bug reports, fixes, features and documentation are all welcome.

**Contents**
- [Before you start](#before-you-start)
- [Making a change](#making-a-change)
- [Contributor Agreement](#contributor-agreement)

## Before you start

- **Bugs and ideas.** Open an issue. For a bug, say what you did, what you expected and what happened instead.
- **Larger changes.** Open an issue first, so we can agree on the approach before you spend time on it.
- **Security problems.** Don't open a public issue. Report them privately, as [SECURITY.md](SECURITY.md) describes.

## Making a change

1. **Set up.** [DEV.md](DEV.md) covers local setup, the architecture, tests, migrations and the quirks of the codebase. Read its "Read this first" section before you change anything.
2. **Follow the standards.** The engineering standards are in [docs/style/](docs/style/README.md). Format only with the repository's settings (`python scripts/check.py --fix static`).
3. **Run the checks.** Run `python scripts/check.py quick` while you work, and `python scripts/check.py` before you open the pull request. CI runs the same pipeline.
4. **Update the docs.** A change to what people see or do updates [SPEC.md](SPEC.md) and the README in the same pull request.
5. **Open a pull request.** Describe what changed and why, and link the issue it fixes. The pull request form asks you to confirm the Contributor Agreement below.

## Contributor Agreement

Zeitwerks offers BlueMeld under the PolyForm Shield License 1.0.0 and also sells commercial licenses ([LICENSE.md](LICENSE.md)). This agreement lets Zeitwerks include your contribution in both.

There is nothing to sign. By submitting a contribution, you agree to these terms with Zeitwerks. A **contribution** is anything you submit for inclusion in the project, such as a pull request, a patch or documentation. The **project** is the software in this repository, under its current name, BlueMeld, or any later one.

1. **You keep your copyright.** Your contribution stays yours, and you can use it in any other way you like.
2. **Copyright license.** You give Zeitwerks a perpetual, worldwide, non-exclusive, royalty-free, irrevocable license to use, copy, modify, distribute and sublicense your contribution, under the project's public license, under Zeitwerks's commercial licenses, or under any other terms Zeitwerks chooses.
3. **Patent license.** You give Zeitwerks, and everyone who receives the project from Zeitwerks, a perpetual, worldwide, non-exclusive, royalty-free, irrevocable license to make, use, sell, offer for sale, import and otherwise transfer your contribution, under any patent claims you can license that your contribution infringes, alone or combined with the project.
4. **It is yours to give.** You confirm that the contribution is your own original work, or that you have the right to submit it under these terms. If your employer has rights in what you write, you confirm that it has agreed. If your contribution includes someone else's work, you say so in the pull request and name its license.
5. **As is.** Except for item 4, you give your contribution as is, without warranties of any kind.
6. **No obligation.** Zeitwerks doesn't have to use your contribution.

Contributing doesn't give you a commercial license. Selling BlueMeld or a modified version of it, or offering it as a hosted service, needs a commercial license from Zeitwerks, as it does for anyone else. Email bluemeld@zeitwerks.com.
