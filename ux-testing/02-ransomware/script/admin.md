# Role: Admin (setup only)

You set the organization up before anyone else plays. Follow `setup/org.md` exactly; the goals
below are the shape of it.

1. **Create the organization** `riverbend` with your admin account (server shell, `create-org`, no
   `--exercise`).
2. **Organization settings:** set the IOC mode to *The review cell confirms indicators*
   (fusion_confirms), the network model to *Separate enclaves*, the coach to *Training*, the model
   policy to *Off*, retention to 365 days. Leave legal hold off (a board hold is placed during play).
3. **Display labels (by hand, not the Exercise button):** Management → **Incident Command**, Gold →
   **IT Operations**, Intel cell → **Fusion cell**, bulletin/bulletins → **Advisory/Advisories**,
   investigator → **Hunter**.
4. **Pipeline:** leave the default `[intel, management]`.
5. **Workspaces:** import `setup/teams.csv` (Enterprise Hunt, Clinical Systems).
6. **Users:** import `setup/users.csv`; confirm the result says 12 created, no errors.
7. **Action catalog:** confirm the five seeded actions, especially that *Isolate a subnet / change
   routing* routes to **netops**.
8. Tell each experienced person to turn on **Show advanced tools** (user menu), and to leave it off
   for **Grace Liu** and **Ben Adeyemi**.

You do not play the incident. If anyone is locked out or a role is wrong, fix it on the Users page.
