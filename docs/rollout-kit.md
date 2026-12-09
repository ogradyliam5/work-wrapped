# Rollout kit

Everything you need to share WorkWrapped with staff once it's deployed
([deployment.md](deployment.md)): a checklist, an announcement you can paste into Teams or email,
answers to the questions people will ask, and what to tell your works council or data protection
officer. There are no invitation campaigns to set up: you tell people it's there, and each person
starts their own story when they want to.

## Before you announce it

- [ ] Grant admin consent with the `adminConsentUrl` printed by the Cloud Shell deployment script (also
      saved in `deployment.json`). Without it, staff see "Need admin approval" when they sign in.
- [ ] Generate your own story from the deployed site, and play it on a phone and on a laptop.
- [ ] Upload the Teams app (`https://<your app>/teams-app.zip`) and pin it for a pilot group with a
      setup policy.
- [ ] If you deployed the Copilot add-on: finish its single sign-on step, upload the Teams app again,
      and check **Agents** in the Microsoft 365 admin center so the right people can use it.
- [ ] Check the tier suits your headcount ([costs.md](costs.md)). Free pauses for the rest of the day
      once its daily quota is used.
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
> It's private to you. It runs in your browser with your own sign-in, WorkWrapped gives your manager
> and IT no way to see your story, and you decide whether to share any of it.
>
> Open it from the **WorkWrapped** app in Teams, or at [your web address]. It takes a minute or two
> to build; a very busy mailbox can take longer.
>
> Questions? [Your contact or channel]

If you deployed the Copilot add-on, add: "If you use Microsoft 365 Copilot, you can also ask
WorkWrapped for your story in Copilot chat."

## Questions people will ask

**Who can see my Wrapped?**
Only you. It's built in your browser using your own Microsoft 365 sign-in. If you keep a copy in
OneDrive it goes in your own OneDrive, with your usual permissions. IT can't open it, and neither can
your manager.

**What does it read?**
What you choose on the setup page: email subjects, senders and dates; your calendar; your Teams
chats; files you created or edited; Planner and To Do tasks. "Short previews" adds the first few
lines Outlook already shows in your inbox. It never downloads full message bodies or attachments.

**Which dates does it cover?**
You choose: this year so far, last year, the last 12 or 6 months, or any dates up to two years with a
name of your own, such as "Promotion period".

**Is this keeping tabs on me?**
No. WorkWrapped has no admin or manager view, and your story isn't compared with anyone else's. It counts things like
meetings and messages only to tell your story, and says plainly what each number means: meetings are
"scheduled", never "attended".

**Does it use AI?**
No, not to build your story: it uses plain calculations. If your organisation has switched on the
Copilot add-on and you ask Copilot to reword your story, Copilot can change the wording and project
names, but it can't change any numbers or invent achievements.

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
| Central collection | None. No server stores anyone's mailbox, calendar, chat or file content. With the optional Copilot add-on, your own App Service builds a person's story in memory when they ask for it in Copilot, saves it to their OneDrive and drops the data; it keeps only build progress (stage and counts). |
| Admin access | Admins deploy the app. WorkWrapped gives them no way to open, generate or read anyone's report. A copy in the person's OneDrive is covered by the organisation's usual compliance tools (eDiscovery, retention), like any other file there. |
| Storage | The person's browser (IndexedDB) and, optionally, their own OneDrive folder `/WorkWrapped`. |
| AI processing | Optional, and only when the person asks Copilot to reword their story. Microsoft 365 Copilot runs inside your tenant's Copilot boundary; its changes are wording only and are validated before use. |
| Retention | The person can delete their story at any time (the OneDrive folder and the browser data). Your organisation's retention policies apply to the OneDrive copy, as to any other file. |
| Reporting across people | None: there is no aggregation, no comparison between people and no admin view. |
| Third parties | None. The app talks only to Microsoft Entra ID, Microsoft Graph and your own WorkWrapped App Service. |
