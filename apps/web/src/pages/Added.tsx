/**
 * #/added: where the hosted service's add-to-your-organisation link comes back (Microsoft's admin consent
 * page returns to /added, and the server forwards it here with only an error code, if there was one).
 */
export function Added({ error }: { error?: string }) {
  if (error) {
    return (
      <main className="page-body">
        <h1 className="title">WorkWrapped wasn't added</h1>
        <p className="lede">
          Microsoft's consent page came back with <code>{error}</code>, so nothing was approved for your organisation. Try
          again from the home page. Adding WorkWrapped needs a Global, Cloud Application or Application Administrator, and
          some organisations only allow apps from verified publishers.
        </p>
        <a className="btn btn-primary" href="#/">
          Back to WorkWrapped
        </a>
      </main>
    );
  }
  return (
    <main className="page-body">
      <h1 className="title">WorkWrapped is now available to your organisation</h1>
      <p className="lede">
        People in your organisation can now open this address, sign in with their work account and build their own story.
        Each story is built in that person's own browser and stays private to them unless they choose to share it.
      </p>
      <h2 className="section">Add it to Teams (optional)</h2>
      <p>
        Download the Teams app package, upload it in the Teams admin center (Teams apps, Manage apps, Upload new app), then
        make it available to the people who should have it.
      </p>
      <div className="hero-actions">
        <a className="btn btn-primary" href="teams-app.zip" download>
          Download the Teams app package
        </a>
        <a className="btn btn-ghost" href="#/">
          Open WorkWrapped
        </a>
      </div>
    </main>
  );
}
