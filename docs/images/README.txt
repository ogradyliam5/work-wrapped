README images

Every image here shows the sample year only: Alex, a fictional colleague at the fictional Contoso.
Never add a screenshot of real data, a real tenant or a real person. The one exception is deploy.gif,
a real deployment into a test tenant: every tenant, subscription and client id, host name and account
name in it is covered with a solid box. Check each frame before replacing it.

  landing.png          the landing page
  setup.png            the setup page with a named custom period ("Atlas launch")
  player-desktop.png   the desktop player, with "How we counted" open beside the card
  report-hub.png       the report hub (highlights)
  sources.png          the report hub's "Sources and definitions" tab
  share.png            the share page, with the post panel and four scenes chosen
  share-card.png       the picture made for a post (1080 x 1080)
  story.gif            eight scenes of the sample year on a phone, looping (the README's capture)
  story.mp4            the same capture as a video, sharper, for posts
  deploy.gif           the deployment, from the Deploy to Azure button to the live site (assembled by
                       hand from a screen recording with ffmpeg; no script regenerates it)

Regenerating them

  1. Build the export template once, then start the web app with any client id (it only shows the
     sign-in buttons; nothing signs in):

       pnpm --filter @workwrapped/export build:template
       VITE_WW_CLIENT_ID=00000000-0000-0000-0000-000000000001 pnpm --filter @workwrapped/web dev

  2. In another terminal, from the repository root:

       npx tsx scripts/readme-screenshots.ts http://localhost:5173    (the seven PNGs)
       npx tsx scripts/readme-capture.ts http://localhost:5173        (story.gif and story.mp4)

     readme-capture.ts needs ffmpeg on the PATH. It fails if story.gif reaches 8 MB; lower GIF_WIDTH,
     GIF_FPS or the palette size in the script if it does.

  3. Look at every image before committing it. Both scripts run in en-GB and Europe/Dublin so the
     numbers agree between images; the sample's "last 12 months" moves with today's date, so its numbers
     change a little from day to day.
