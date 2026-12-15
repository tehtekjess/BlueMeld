# BlueMeld operator's guide: one deployment per incident

This guide is for the incident response firm's operators. It walks through one incident from start to finish: standing BlueMeld up for it, loading the firm's setup, closing the incident out, handing the customer their data, and destroying every copy the firm holds.

Every command runs on the deployment's host, in bash, from the folder that holds `docker-compose.yml`. The examples use the organization `acme`; put your own slug in its place. Commands that make a file write it to standard output, so redirect them into a file; `-T` keeps Docker from adding a terminal that would corrupt the file.

```bash
docker compose exec -T app bluemeld <command> … > <file>
```

On a Windows host, use WSL, or Git Bash after `export MSYS_NO_PATHCONV=1` (otherwise Git Bash turns the containers' `/tmp/…` paths into Windows paths). Windows PowerShell 5.1 re-encodes whatever a `>` redirect writes, which breaks every file these commands make; the packages in parts 3 and 4 are built inside the container and copied out for that reason.

The incident drill, `backend/scripts/incident_drill.py`, runs this guide's commands as they are written here, on a throwaway stack, and fails when the guide and the commands drift apart (DEV.md, "Incident drill").

**Contents**
1. [Stand up a deployment](#1-stand-up-a-deployment)
2. [Load and configure the organization](#2-load-and-configure-the-organization)
3. [Close out](#3-close-out)
4. [Hand over the customer's data](#4-hand-over-the-customers-data)
5. [Sanitize](#5-sanitize)
6. [Appendix: where data lives](#appendix-where-data-lives)

## 1. Stand up a deployment

Each incident gets a deployment of its own: one host, one database, one store of files, and one organization in it. Nothing of another customer is ever on the same server, and at the end (part 5) the whole deployment is destroyed.

### What you need

- **A host for this incident only:** a VM with Docker Engine and Docker Compose v2. Size it as the README's Requirements section says; an incident's evidence usually needs more disk than its people need CPU.
- **A name and TLS,** when analysts reach it over a network: a DNS name, a certificate, and a TLS-terminating reverse proxy in front of the app's port.
- **Where evidence goes:** the `objects` volume on the host (the default), or an S3-compatible bucket. For evidence nobody can change, create the bucket with object lock. Choose the lock's length with part 5 in mind: nobody can delete a locked file before its lock ends, the firm included, so the deployment can't be fully sanitized before then.
- **The BlueMeld release,** copied onto the host: `git clone --branch v0.3.0 <the repository's URL>` gives the newest. Work in its folder from here on.

### Configure it

```bash
cp .env.example .env
chmod 600 .env
```

Then, in `.env`:
- **`POSTGRES_PASSWORD`:** a long random value (`openssl rand -hex 24` makes one).
- **`BLUEMELD_BASE_URL`:** the address analysts open, such as `https://acme-ir.yourfirm.example`. Behind TLS, also set **`BLUEMELD_COOKIE_SECURE=true`**.
- **`BLUEMELD_PORT`:** the host port, if 8000 is taken. Keep it off the network, so analysts reach the app only through the proxy, over TLS: Docker publishes a port on every interface, and its own firewall rules let traffic past host firewalls such as ufw. With the proxy on the same host, set `BLUEMELD_PORT=127.0.0.1:8000`, and then **`FORWARDED_ALLOW_IPS=*`**, since nothing but the host can reach the port; with the proxy elsewhere, set `FORWARDED_ALLOW_IPS` to the address the app sees it connect from. Without it, every sign-in counts against the proxy's one address, and the sign-in throttle locks everyone out together.
- **`BLUEMELD_DEMO_MODE`:** leave it `false`. The demo organization has no place on a customer's deployment.
- **For S3:** `BLUEMELD_STORAGE_BACKEND=s3`, the bucket's `BLUEMELD_S3_*` settings, and `BLUEMELD_OBJECT_LOCK_DAYS` when the bucket has object lock. DEV.md lists the permissions the account needs, including those the purge uses.
- **For single sign-on:** the `BLUEMELD_OIDC_*` settings, with `BLUEMELD_OIDC_ORG_SLUG` set to the slug you will give the organization in part 2.
- **Models:** leave `ANTHROPIC_API_KEY` and `BLUEMELD_LOCAL_MODEL_BASE_URL` empty unless the customer has agreed to their data going to that model. The organization's model policy starts **Off**, unless your kit sets it (part 2).

`.env.example` names every setting the stack takes, and DEV.md's Configuration section says what each one does. `.env` holds the deployment's secrets: keep it readable by you alone, and it is on part 5's checklist.

### Start it

```bash
docker compose pull
docker compose up -d --wait
```

This downloads the release's image from GitHub's registry, starts the database and the app, and returns once both answer their health checks. With no internet access on the host, copy the two images across with `docker save` and `docker load`, or build the image there with `docker compose up -d --build --wait`. The app brings the database up to date as it starts. Check it from the host:

```bash
curl -fsS http://localhost:8000/v1/health
```

(with your `BLUEMELD_PORT`'s port in place of 8000). It answers `{"ok":true,"version":"…"}` with the version you deployed. The server has no organization yet, so for 15 minutes after each start its sign-in page offers to set BlueMeld up, to whoever opens it first. For an incident, part 2 makes the organization from your kit with `create-org` instead, which ends that setup: until then, keep the address to yourself.

**Back it up during the incident** as the README's Backups section says. Every backup is another copy of the customer's data: list where each one goes, because part 5 destroys them all.

## 2. Load and configure the organization

### The firm kit

A kit is your firm's BlueMeld setup as one JSON file: the settings, the review pipeline, the action catalog, the coach's question bank and data sources, the canned questions, the TTP templates, your curated threat actors with their briefs, and a starter list of requirements. It holds no incident data: no teams, people, boards, evidence or reports, and none of the deployment's own settings (internal DNS domains, legal hold, single sign-on, webhooks, API clients).

Keep the kit in your firm's version control. The file is indented and its lists are in a fixed order, so a diff shows exactly what changed. Treat it as you treat any internal document: actor briefs carry the TLP marking they were written with.

**Export a kit** from a template organization, or from the last incident before you sanitize it:
- in Admin, **Organization**, **Firm kit**, **Export kit**; or
- on the host:

  ```bash
  docker compose exec -T app bluemeld export-kit --org acme > kit.json
  ```

Both are recorded in the audit log.

**Read a kit before you reuse it.** A kit exported from an incident carries that incident's requirements and the live briefs of its actors, which may name the customer. Remove anything that belongs to them before the kit goes into version control. A kit also carries the model policy: check that it suits the next customer (part 2, "Configure it for this incident").

### Create the organization: one command

Prepare three files on the host:
- **`kit.json`:** the firm kit (above).
- **`teams.csv`:** one row per team, with the columns `name,slug,code`. The slug and code are optional: the slug is made from the name, and a code (2 to 10 letters and digits, starting with a letter, on every report key) is suggested. Most incidents need one team; split into teams, by network enclave say, only when the work calls for it.

  ```csv
  name,slug,code
  Incident team,ir,IR
  ```
- **`users.csv`:** one row per person, with the columns `email,display_name,password,roles,tlp_clearance,executor_groups`. Roles are separated by `;`: `investigator@<team slug>`, `lead@<team slug>`, `intel`, `intel_lead`, `management`, `gold`, `admin`. Leave the password blank for people who sign in with single sign-on. The IR lead needs `management`: Management sets the requirements, decides what the teams suggest for their plans, and reads every team's plan (below, "Start the plan").

  ```csv
  email,display_name,password,roles,tlp_clearance,executor_groups
  lee@yourfirm.example,Lee Park,<a strong password>,lead@ir,AMBER,
  ian@yourfirm.example,Ian Shaw,,intel_lead,RED,
  mara@yourfirm.example,Mara Cole,,management,AMBER,
  ```

Copy them into the container. Each goes in through `cat`, as the app's own user and readable by it alone, whatever its permissions on the host:

```bash
docker compose exec -T app sh -c 'umask 077; cat > /tmp/kit.json' < kit.json
docker compose exec -T app sh -c 'umask 077; cat > /tmp/teams.csv' < teams.csv
docker compose exec -T app sh -c 'umask 077; cat > /tmp/users.csv' < users.csv
```

Then read the first admin's password, on its own line, so it is never shown and never reaches your shell history:

```bash
IFS= read -rsp 'Admin password: ' ADMIN_PASSWORD; echo
```

and create the organization, giving the password on standard input:

```bash
printf '%s\n' "$ADMIN_PASSWORD" | docker compose exec -T app bluemeld create-org \
  --name 'Acme incident 2026-10' --slug acme --admin-email ir-lead@yourfirm.example --admin-password - \
  --kit /tmp/kit.json --teams /tmp/teams.csv --users /tmp/users.csv
unset ADMIN_PASSWORD
docker compose exec -T app rm /tmp/kit.json /tmp/teams.csv /tmp/users.csv
```

Then delete `users.csv` on the host, or keep it where you keep passwords: it holds the people's first passwords. It never goes into version control with the kit.

The command reads every file and checks the CSV files' columns first, then creates the organization and loads the kit, the teams and the people in one go. If any step is refused (a kit value, a bad team code, a file without its `name` or `email` column), it says why, names the flag, and creates nothing. Otherwise it prints what each step did:

```
Created organization acme (org_…) with admin ir-lead@yourfirm.example
Imported the kit: 11 settings; observable types 1, pipeline 2, action catalog 6, question bank 32, …
Left out of pipeline: legal. An external stage needs a service account and secret of its own; add it in Admin, Pipeline
Imported teams: 1
Imported people: 3 created, 0 updated
```

A row it could not use is listed with its line ("Users file, line 4: unknown role wizard"), and the rest are imported; fix the row in Admin, **Users**. Whoever the users file makes an admin is named ("Made admins: …"). The users file can't take the first admin's admin role away, nor change their password or clearance.

**What a kit leaves out, and why:**
- **An external review stage:** its service account and secret belong to one deployment. Add the account in Admin, **Integrations**, then the stage in **Pipeline**.
- **A template for a technique this server's ATT&CK doesn't have:** import ATT&CK in Admin, **ATT&CK**, then add the template in the Intel console.
- **An actor or requirement the organization already has:** nothing is doubled.

### Or create it in the browser

Only the organization and its first admin need the command line, because nobody can sign in before they exist. Run it without `-T`, so it has a terminal: with `-` it then asks for the password without showing it:

```bash
docker compose exec app bluemeld create-org \
  --name 'Acme incident 2026-10' --slug acme --admin-email ir-lead@yourfirm.example --admin-password -
```

Then sign in as that admin and load the rest:
1. Admin, **Organization**, **Firm kit**, **Import kit**: choose `kit.json`. The page says what the kit brought over and what it left out.
2. Admin, **Workspaces**, **Import CSV**: choose `teams.csv`.
3. Admin, **Users**, **Import CSV**: choose `users.csv`. The page lists any row it could not use.

Both routes give the same organization: the buttons run the same code as the command. A kit can be imported only before the first board exists; after that it is refused, because a kit sets up a new incident.

### Configure it for this incident

In Admin, **Organization**, set what belongs to this incident rather than to the firm's kit, then **Save**:
- **Internal DNS domains:** the customer's internal domain suffixes, so their machine names are read as machines, not public domains.
- **What Management sees:** *Everything, live* when Management is the incident commander; *Reviewed work only* when it is a white cell judging reports.
- **Model policy:** keep it **Off** unless the customer has agreed, in writing, to their data going to a model provider. **Local only** keeps model calls on an endpoint you run.
- **Retention:** leave it blank (keep everything) during an incident. Retention deletes closed boards, and their action requests with them, before the close-out package and the handover can take them.
- **Legal hold:** turn it on if the customer asks you to preserve everything. It must be lifted before the data can be sanitized.
- **Local accounts:** turn them off once single sign-on works for everyone (your own sign-in first).

Then give the teams the customer's network: a team lead imports the asset list in the investigator app (**Environment**, **Import systems CSV**), or the Intel cell builds the common operating picture from the customer's asset list or network diagram (Intel console, **COP**, **Build from a CSV or diagram**) and releases it to the teams.

### Start the plan

Each team works from its **Plan**, the first page it lands on. Management and the Intel cell open every team's plan under **Plans**, which counts the teams with something waiting for them. Set it up in this order, once people can sign in:

1. **Requirements.** The IR lead, in Management, opens **Requirements** and writes what the incident has to answer, with why each matters. The kit may bring a starter list. Anyone else suggests one, for Management to approve.
2. **What the team knows, and its working theory.** Each team writes its facts and assumptions under **What we know**, and suggests a working theory. The IR lead or the Intel cell approves it.
3. **Hypotheses and questions.** Each hypothesis says what the team thinks the actor did at one stage, under its ATT&CK tactic. Under each go the questions that would show whether it holds; a question can also sit straight under a requirement. The team suggests them, and Management or the Intel cell adds them or approves them. Management, the Intel cell and the team's lead give each question its priority and its owner, and the team works them in that order.
4. **Investigation plans.** For each question, the team writes the technical questions that would answer it: the sources to look in, the queries or actions to run there, and what each looks for. It records what came of each.
5. **Investigations.** A team member starts an investigation from a question (**Start an investigation** in its menu), or links one already open. A technical question can be worked in a linked investigation, and its results then cite that investigation's cards. Management or the Intel cell answers the question from what the team found.
6. **The coach.** **Coach**, beside the plan's own button, opens a panel that reviews the plan: its checks point out what may be missing, such as a tactic with TTP reports and no hypothesis, an assumption no question tests, a hypothesis with no question, or a requirement nothing on the plan supports, and each opens the plan's own dialog filled in, for the person to send or not. The checks need no model. With a model allowed by the model policy (and the person's own coach set to a model, with allowance left), it also adds its own observations and another reading of the facts, and answers questions about the plan; without one, a review has its checks alone and asking waits, and the panel says why. It reads that one team's plan, changes nothing, and stops while the Intel cell has paused the coach.
7. **Download.** **Download**, over the plan's list of hypotheses and questions, gives the plan as two CSV files: its questions, and the queries and actions of their investigation plans. They are for whoever works in a spreadsheet: the customer's own team, say.

**The IR lead needs the Management role.** An admin alone sees no team's plan. If the IR lead signs in as the organization's first admin, give that account the Management role too, in Admin, **Users**.

### At the end: keep the kit

Before you close out, export the kit again if the incident improved it (a new template, a better question, a curated actor), and commit it to your firm's version control for the next incident.

## 3. Close out

### Archive the incident

When the response is over, archive the incident first. From then on the incident's data can't change, so the close-out package and the customer's handover are built from data that stays exactly as it is.

**Archive it**, either:
- in Admin, **Organization**, **Archive the incident**: type the organization's name to confirm, then **Archive incident**; or
- on the host:

  ```bash
  docker compose exec -T app bluemeld archive --org acme
  ```

Both are recorded in the audit log, the command as the server's own action.

**What read-only means:**
- Every change to the incident's data is refused, for everyone, whatever their role: "The incident is archived, so it is read-only". That includes service accounts, and a change someone was saving at the moment you archived.
- People can still sign in and out, read everything, download evidence and exports, and change their own preferences.
- Admin can still change what controls access and configuration: the organization's settings (including legal hold, which must be lifted before sanitizing), a board's own legal hold (from the board's More menu, if you are on its team), people (to deactivate an account or add a reviewer), service accounts and webhooks. Teams, the pipeline, the action catalog, a kit import and everything else stay read-only.
- Every area shows "Archived <date>: this incident is read-only" under its top bar, and boards show no controls that change anything. Other people's open pages show it as soon as they come back to the window.
- Background work waits: queued jobs stay queued, scheduled bulletins are not sent, and the retention sweep leaves the organization alone, so nothing disappears before the handover. Webhooks still deliver what the organization recorded before you archived.
- A background job that was already running when you archived finishes. Archive once the analysts have stopped working.

**Unarchive** makes the incident live again, if something must still change: **Unarchive** on the same Admin panel, or

```bash
docker compose exec -T app bluemeld unarchive --org acme
```

Anything built while the incident was archived, such as a close-out package or a handover, no longer matches it once something changes: archive again and build them again.

### Build and check the close-out package

[Archive the incident](#archive-the-incident) first, so nothing can change after the package is built: the package is final. The README's `Archived:` line says whether the incident was archived when the package was built, and since when; the command's summary and the Admin panel say so too. A package built from a live incident says `Archived: no`: archive, then build it again.

The close-out package is the incident's final record for the customer. Build it inside the container, then copy it out; this works the same from bash, PowerShell or cmd (a `>` redirect on the host is not safe in Windows PowerShell 5.1, which corrupts binary output):

```bash
docker compose exec -T app sh -c 'bluemeld close-out --org acme > /tmp/acme-closeout.zip'
docker compose cp app:/tmp/acme-closeout.zip ./acme-closeout.zip
docker compose exec -T app rm /tmp/acme-closeout.zip
```

Or, signed in as the organization's admin, use **Admin → Export → Download close-out package**. Both make the same package, and both are recorded in the audit log (`organization.closed_out`). The command prints a summary on standard error: how many versions, events, evidence items, action requests and audit entries the package holds, and the marking to handle it at.

**Handle the whole package at its marking:** the most restricted marking of any version of the incident (the README's `Marking:` line, the summary's last line, and the warning in Admin). The timeline, evidence index and logs hold material from every version, so the package as a whole is never less sensitive than the incident's most restricted report.

What is in it:

| File | What it holds |
|---|---|
| `README.txt` | The incident, who built the package and when, the BlueMeld version, the package's marking, and what each file is |
| `reports/` | Every accepted version of every TTP report as a PDF (`<KEY>-v<N>-TLP-<marking>.pdf`) and as a standalone replay that opens in a browser and loads nothing from the network (`….replay.html`). Recalled versions are left out. AMBER+STRICT and RED versions come as PDF only unless **Allow standalone HTML replays for TLP:AMBER+STRICT and TLP:RED** is on in Admin → Organization; the README lists them |
| `timeline.csv` | Every event on every board of every team, in time order; events whose time is not known come last |
| `evidence-index.csv` | Every piece of evidence with its SHA-256, and what reading its stored file back found: `verified`, `missing`, `unreadable`, `hash mismatch` or `tombstoned`. The files themselves go in the customer handover |
| `action-log.csv`, `action-log.json` | Every action request with its decisions, the authority it was approved on and its outcome; the JSON file has each request's full history |
| `audit-log.csv` | The organization's whole audit log, oldest first |
| `SHA256SUMS` | The SHA-256 of every other file |

The teams' plans are not in the package. The handover holds them (part 4), and each team's plan downloads as two CSV files from **Download** over its list, also once the incident is archived.

**To share reports with a wider audience,** build a second package with `--max-tlp` (or **Reports up to** in Admin) set to the audience's marking, for example `--max-tlp AMBER`, and share **only its `reports/` folder**. `--max-tlp` limits the reports; the rest of that package still holds the whole incident and keeps the package's marking.

Check the package before you send it:

```bash
mkdir acme-closeout && cd acme-closeout && unzip -q ../acme-closeout.zip
sha256sum -c SHA256SUMS
grep -c -E ',(missing|unreadable|hash mismatch)$' evidence-index.csv
cd ..
```

Every line of `sha256sum -c` should end in `OK`. The `grep` counts evidence files that are missing, unreadable or fail their hash:
- **unreadable** means the store failed to answer (throttling, a network failure, a permission problem): fix the store and build the package again;
- **missing** and **hash mismatch** need explaining to the customer before the package goes out, and those files can't be in the handover either.

The command is refused (and Admin answers "The standalone replay player is not built; run the frontend build") when a version needs its replay and the server was built without the frontend: the Docker image always has it.

## 4. Hand over the customer's data

The handover is the customer's copy of everything the deployment holds of their incident, so they can keep it after you destroy yours (part 5). Build it after the incident is archived and the close-out package is checked (part 3), so it is final.

### What it holds

One zip, readable without BlueMeld:
- **`tables/`:** every table the organization has rows in, one JSON file each: boards, cards, events, observables, systems, reports and their versions, action requests, the audit log, and the rest.
- **`files/`:** every evidence file, asset list and network diagram, under a name a person can read: `files/<team>/board-<n>/<evidence id>-<name>` and `files/<team>/uploads/<upload id>-<name>`. Each was read back against the SHA-256 taken when it arrived.
- **`manifest.json`:** every table with its row count, every file with its size and SHA-256, and any file that is missing, unreadable, changed or was deliberately removed (tombstoned).
- **`close-out/`:** the close-out package (part 3).
- **`README.txt`** and **`SHA256SUMS`**.

It leaves out every credential: password hashes, service accounts' and webhooks' secrets, webhook URLs, and sessions. It also leaves out people's profile pictures, and the ATT&CK catalog, which is public.

### Build and check it

Build it inside the container, then copy it out; as with the close-out package, this works the same from bash, PowerShell or cmd (a `>` redirect on the host is not safe in Windows PowerShell 5.1). The container needs free space for about twice the incident's files while it builds:

```bash
docker compose exec -T app sh -c 'bluemeld handover --org acme > /tmp/acme-handover.zip'
docker compose cp app:/tmp/acme-handover.zip ./acme-handover.zip
docker compose exec -T app rm /tmp/acme-handover.zip
```

The command prints the archive's SHA-256 on standard error. Write it down: it is the customer's receipt. Its last line says whether the incident was archived; if it says the incident is not archived, archive it and build the handover again, so it is final (the README's `Archived:` line says the same). If it also says "Check manifest.json: … files are missing, unreadable or fail their hash", look at `not_included` and at any file marked `hash mismatch` in `manifest.json` before you deliver it, and tell the customer what you found. An `unreadable` file means the store failed to answer: fix the store and build the handover again.

Check the archive:

```bash
sha256sum acme-handover.zip            # the same SHA-256 the command printed
mkdir acme-handover && cd acme-handover && unzip -q ../acme-handover.zip
sha256sum -c SHA256SUMS                # every file: OK
cd ..
```

### Encrypt it, deliver it, and get a receipt

The handover holds everything, TLP:RED material included. Never send it unencrypted.

1. Encrypt it with a strong passphrase, either with 7-Zip (AES-256, file names hidden too):

   ```bash
   7z a -t7z -mhe=on -p acme-handover.7z acme-handover.zip
   ```

   or with `age`:

   ```bash
   age -p -o acme-handover.zip.age acme-handover.zip
   ```
2. Deliver the encrypted file the way the customer agreed (their file transfer service, or an encrypted drive in person).
3. Send the passphrase another way: a phone call, or a different messaging system. Never in the same email or chat as the file.
4. Ask the customer to decrypt it, run `sha256sum` on the zip, and confirm the SHA-256 matches the one you wrote down. Keep their confirmation, and the SHA-256, for part 5, Sanitize.

### A restorable database, on request

Some customers want their incident back in a BlueMeld of their own. Give them two more files: a dump of a copy of the database with every credential removed, and the stored files in the layout BlueMeld reads them from. Both copy the whole server, so the dump refuses a server with more than one organization.

```bash
docker compose cp scripts/handover_dump.sh db:/tmp/handover_dump.sh
docker compose exec -T app bluemeld scrub-sql \
  | docker compose exec -T db sh -c 'sh /tmp/handover_dump.sh > /tmp/acme-database.dump'
docker compose cp db:/tmp/acme-database.dump ./acme-database.dump
docker compose exec -T -u root db rm /tmp/handover_dump.sh /tmp/acme-database.dump
docker compose exec -T app sh -c 'tar -C /data -cf /tmp/acme-objects.tar objects'
docker compose cp app:/tmp/acme-objects.tar ./acme-objects.tar
docker compose exec -T app rm /tmp/acme-objects.tar
```

The dump and the tar are written inside the containers and copied out, for the same reason as the handover. Only the scrub SQL, which is text, goes through the host.

The dump is made from a scratch copy: the script copies the database, removes the credentials there with the statements `bluemeld scrub-sql` prints, dumps the copy, and drops it, also when it fails or is interrupted. The live database is only read. The copy also has local accounts turned on, because it can't use your identity provider. With S3 storage, the files are in the bucket instead: copy the objects under the organization's id with the store's own tools.

Encrypt and deliver both with the handover, with their SHA-256. The customer restores them onto an empty stack as the README's Backups section describes (`pg_restore` the dump, then extract the tar), and starts BlueMeld. Nobody has a password in the copy, so they set one for an admin of the incident, who signs in first: your first admin (`ir-lead@yourfirm.example` here), unless the users file made someone else an admin too. `--activate` turns the account back on if you deactivated it at close-out; without it, the command refuses a deactivated person, since the password alone wouldn't let them in:

```bash
IFS= read -rsp 'New password: ' PASSWORD; echo
printf '%s\n' "$PASSWORD" | docker compose exec -T app bluemeld reset-password --org acme --email ir-lead@yourfirm.example --activate
unset PASSWORD
```

That person then gives everyone else a new password in Admin, **Users**. Service accounts and webhooks come back turned off and without secrets: the customer adds their own.

## 5. Sanitize

When the customer has confirmed the handover's SHA-256, destroy every copy of their data the firm holds: in the deployment first, then everywhere outside it. Keep the record and the signed checklist; they are the firm's proof, since the deployment they describe will be gone.

### Purge the organization

The incident must be archived (part 3), and any legal hold lifted, the organization's and every board's: a hold says the data must be kept, so the purge refuses while one is on. An admin can lift either on the archived incident. Run it once nobody is working in BlueMeld any more:

```bash
docker compose exec -T app sh -c 'bluemeld purge-org --org acme --confirm acme --handover-sha256 <the SHA-256 the customer confirmed> > /tmp/acme-sanitize-record.json'
docker compose cp app:/tmp/acme-sanitize-record.json ./acme-sanitize-record.json
docker compose exec -T app rm /tmp/acme-sanitize-record.json
```

`--confirm` repeats the slug, because nothing undoes a purge. `--handover-sha256` must be the SHA-256 of a handover built while the incident was archived as it is now; leave it out only when there was no handover. The purge deletes every stored file of the organization (every version, in S3), then every row of it in every table: its people, sessions, boards, evidence records, reports, audit log, coach exchanges and jobs. It then checks that nothing of it is left, and only then deletes the organization itself (and, when it was the server's only organization, the server's sign-ins in progress and its queued jobs). The summary line says what it found:

```
Purged acme: 4812 rows in 53 tables and 37 files deleted. The check found nothing of it left.
```

If the command refuses (exit status 1), it deleted nothing: fix what it says and run it again. If it deleted data but something is left (exit status 3), the record still says what, in its `left` part, and the organization stays, archived and empty, so running the purge again finishes the job:
- **`kept_files`:** files the store refused to delete. A date is when an S3 object lock ends: under a COMPLIANCE lock nobody can delete them before then, the firm included (a GOVERNANCE lock can be lifted by an account allowed to). Run the purge again after that date. No date means the store refused without naming a lock: check that the account has `s3:DeleteObjectVersion` and `s3:GetObjectRetention` (DEV.md). With local storage and `BLUEMELD_OBJECT_LOCK_DAYS`, `docker compose down -v` below removes them.
- **`scratch_databases`:** a restorable handover's scratch copy (part 4) left behind by an interrupted dump. It holds the customer's data. Drop it, then run the purge again: `docker compose exec -T db psql -U bluemeld -c 'DROP DATABASE <name>'`.
- **`rows` or `files`:** something written while the purge ran, or something it couldn't delete. Run it again; report it as a defect if it stays.

A purge that was interrupted (`"check": "interrupted"`) deleted the files its record counts and kept every row: run it again.

### Destroy what lies outside the deployment

The purge reaches only what BlueMeld holds, and it deletes rows, not the disk blocks they were written to. Work through the rest and sign each line:

| What | How | Done by | Date |
|---|---|---|---|
| The deployment's volumes | `docker compose down -v`: the database (`pgdata`) and the stored files (`objects`) | | |
| Copies on the host | Every handover, close-out package, dump, objects tar and kit export left on the host or a jump box, except the sanitize record and the firm's kit | | |
| Secrets | `.env` and the model routing file: revoke every key made for this incident (S3, model provider, OIDC client secret), then delete the files | | |
| Backups | Any backup of the deployment made during the incident (README, Backups), wherever it was copied | | |
| Logs | The reverse proxy's access logs, and the containers' logs wherever Docker's logging driver sent them (journald, syslog, a log service): they hold search URLs, which can name IOC values | | |
| Shell history | The host's shell history, which names the customer's people (`create-org`, `reset-password`) | | |
| The S3 bucket | When the files were in S3: every object version under the organization's id, or the whole bucket, once every lock has ended (`mc rm --recursive --versions --force`, or `aws s3api delete-object --version-id` for each version) | | |
| The machine | Destroy the VM with its disks and snapshots, or wipe the host's disks. On a server kept for other incidents, deleted rows stay in the database's files until its volume or disk is destroyed | | |
| Names and keys | The DNS records, the TLS certificate and its key, and the deployment's OIDC app registration | | |
| Webhook targets | The Slack or Teams channels and the endpoints webhooks posted to, if they belonged to this incident | | |
| Analysts' machines | Each analyst deletes their downloads (exports, evidence, packages) and clears the site's data in their browser | | |
| Model providers | If the model policy allowed cloud models: the provider keeps prompts for its own retention period, under its terms. Record what the terms say, or the request made to delete them | | |

Sign-off: _name, role, date_ for the firm, and, if the engagement asks for it, for the customer.

## Appendix: where data lives

Every place a deployment's data can be, what it holds, and what removes it in part 5.

| Where | What it holds | Removed by |
|---|---|---|
| The `pgdata` volume (PostgreSQL) | Every row: the organization, its people and sessions, boards, cards, events, observables, systems, reports, action requests, evidence records, the audit log, coach exchanges and jobs | The purge deletes the rows; `docker compose down -v` deletes the volume, and with it the database files that still hold deleted rows |
| The `objects` volume, at `/data/objects` in the app container (local storage) | Every stored file: evidence, asset lists and network diagrams, under the organization's id | The purge, then `docker compose down -v` |
| The S3 bucket (S3 storage) | The same files, every version of each | The purge, once every lock has ended; then the bucket line of the checklist |
| `/tmp` in the app and database containers | A package, dump or input file, only while its command runs: each block of commands removes its own | `docker compose down -v` removes the containers |
| `.env`, and the model routing file | The deployment's secrets: the database password, the S3, model provider and OIDC keys | The checklist's secrets line |
| The host's folder | The kit, the CSV files (`users.csv` holds first passwords), close-out packages, handovers, dumps, tars, and the sanitize record | The checklist's copies line; keep only the sanitize record and the firm's kit |
| Backups made during the incident | A full copy of the database and the files | The checklist's backups line |
| Docker's logs, and the reverse proxy's | Request lines with URLs, which can name IOC values, and the server's own messages | The checklist's logs line |
| The host's shell history | Commands, which name the customer's people | The checklist's shell history line |
| Analysts' machines | What they downloaded (exports, evidence, packages), and the site's data in their browser | Each analyst, on the checklist |
| Webhook targets | Whatever the organization's webhooks posted | The checklist's webhook line |
| A model provider | Prompts and answers, if the model policy allowed cloud models | The provider's own retention; the checklist's model line |

The firm's kit holds no incident data once you have removed what an incident added to it (part 2, "Read a kit before you reuse it"), and the sanitize record holds the organization's name and counts, never its data.
