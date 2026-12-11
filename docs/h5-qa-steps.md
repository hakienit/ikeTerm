# H5 (IKE-277): manual steps for the phase QA round

Not covered by `e2e/` or `e2e-real/`. Run on the Dev app, once, before the push.

## AC23c: no lock-out on update (Dev app)

1. Back up the whole folder, `secrets.json` included: `cp -Rp ~/.iketerm-dev ~/iketerm-dev.backup-h5`. Never restore only some files: `desktops.json` and `desktop-keys/` must come from the same backup, or neither.
2. Note which Dev host runs (`host.json` in `~/.iketerm-dev`, field `pid`).
3. Build and open the new Dev app: `npm run dev:relaunch` (in the background).
4. Settings › Agent, card "Sandbox và Desktop": this Desktop is accepted. The "no roles" text shows only while the old host still runs.
5. Open a terminal and type a command (`echo ok`): it prints.
6. Run one tracked task with `claude --model claude-haiku-5-5` (a short prompt): its phases show in the Agents view.
7. Quit the host (Settings › Agent, or "Dừng tất cả"): it ends, no 20 s wait.
8. Open ikeTerm again: the Desktop is accepted at once (no "chưa duyệt được", no recovery text).

## AC16b: manual

Check the criterion of AC16b in `docs/h5-host-roles-spec.md` on the Dev app by hand; list what was seen on screen and what was not.

## Report

For each step: checked or not, platform, build. Unchecked steps go in the phase QA ticket.
