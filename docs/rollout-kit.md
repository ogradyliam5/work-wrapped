# Rollout kit

Everything you need to share WorkWrapped with staff once it's deployed
([deployment.md](deployment.md)): a checklist, an announcement you can paste into Teams or email,
answers to the questions people will ask, and what to tell your works council or data protection
officer.

## Before you announce it

- [ ] Generate your own Wrapped from the deployed site, and play it on a phone.
- [ ] Decide whether to grant admin consent for the optional sources (Teams channels, meeting
      transcripts, the Copilot Chat API). Without it, people still get the full Analytics version.
- [ ] Upload the Teams app package and pin it for a pilot group with a setup policy.
- [ ] Ask two or three people outside IT to try it and tell you what confused them.
- [ ] Share the "How WorkWrapped handles your data" answers below with your data protection officer
      and, where you have one, your works council.
- [ ] Pick a send date in the first or last weeks of December, when people like looking back.

## Announcement

Paste into a Teams post, Viva Engage or an email. Replace the bracketed parts.

> **Your 2026, wrapped**
>
> We've turned on WorkWrapped: a short, animated look back at your year at work. It shows the
> projects you drove, the milestones you hit and the people you worked with most, built from your own
> Microsoft 365.
>
> It's private to you. It runs in your browser with your own sign-in, nobody else (including IT and
> your manager) can see your story, and you decide whether to share any of it.
>
> Open it from the **WorkWrapped** app in Teams, or at [your web address]. It takes about a minute to
> build.
>
> Questions? [Your contact or channel]

## Questions people will ask

**Who can see my Wrapped?**
Only you. It's built in your browser using your own Microsoft 365 sign-in. If you keep a copy in
OneDrive it goes in your own OneDrive, with your usual permissions. IT can't open it, and neither can
your manager.

**What does it read?**
What you choose on the setup page: email subjects, senders and dates; your calendar; your Teams
chats; files you created or edited; Planner and To Do tasks. "Short previews" adds the first few
lines Outlook already shows in your inbox. It never downloads full message bodies or attachments.

**Is this measuring my productivity?**
No. There are no scores, no rankings and no comparisons with anyone else. It counts things like
meetings and messages only to tell your story, and says so plainly ("scheduled", "at least"), never
"productive".

**Does it use AI?**
The standard version uses plain calculations. If your organisation has switched on the Copilot
option, Microsoft 365 Copilot can improve wording and project names, but it can't change any
numbers or invent achievements. Deeper AI research is a separate button you'd have to press.

**Something's wrong in my story.**
Open your report, then confirm, edit or hide any highlight, rename or merge projects, or pick a
different defining achievement. The story updates around your changes.

**Can I delete it?**
Yes. Open your report, go to **Privacy and data** and choose **Delete my Wrapped**: it removes every
version from your browser and the copy in your OneDrive.

**Can I share it?**
If you want to. Choose which scenes to include and download them as a single file. Nothing is shared
unless you do this.

## How WorkWrapped handles your data

A summary for data protection officers and works councils. The details are in
[SECURITY.md](../SECURITY.md) and [architecture.md](architecture.md).

| Question | Answer |
|---|---|
| Lawful scope | Each person processes their own data, with their own delegated permissions, on their own device. |
| Central collection | None. No server stores or receives anyone's mailbox, calendar, chat or file content. |
| Admin access | Admins deploy the app. They can't open, generate or read anyone's report. |
| Storage | The person's browser (IndexedDB) and, optionally, their own OneDrive folder `/WorkWrapped`. |
| AI processing | Optional. Microsoft 365 Copilot runs inside your tenant's Copilot boundary; AI can only propose wording changes that are validated before use. |
| Retention | Controlled by the person; deleting the OneDrive folder and the browser data removes it. |
| Monitoring | Not possible: there is no reporting across people, no aggregation and no ranking. |
| Third parties | None. The app talks only to Microsoft Entra ID, Microsoft Graph and, if used, your own WorkWrapped MCP server. |
