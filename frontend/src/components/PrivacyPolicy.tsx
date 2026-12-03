// The policy itself: the public /privacy page and the account window's
// Privacy tab both show it

const EMAIL = "privacy@gohopin.dev";

const h2 = "font-heading text-2xl font-semibold pt-6";
const h3 = "font-heading text-lg font-semibold pt-2";
const list = "list-disc pl-6 space-y-2";
const a = "text-orange-700 underline underline-offset-2 hover:text-orange-900";

const Mail = () => (
  <a href={`mailto:${EMAIL}`} className={a}>
    {EMAIL}
  </a>
);

const Ext = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={a}>
    {children}
  </a>
);

// Its headings sit one level below the title it is shown under: the page's
// h1, or with nested the account window's h2
export default function PrivacyPolicy({ nested }: { nested?: boolean }) {
  const Heading = nested ? "h3" : "h2";
  const Subheading = nested ? "h4" : "h3";
  return (
    <div className="flex flex-col gap-4 font-body text-gray-800 leading-relaxed break-words [&_code]:text-[0.9em]">
      <p className="text-gray-600">Effective date: December 2, 2026</p>
      <p>
        HopIn is a web app for planning carpools with friends: a group shares a
        live map, the driver gets a route past every pickup, and the fuel cost
        of a trip is split fairly. This policy explains what HopIn collects,
        why, who else receives it and how to delete it.
      </p>

      <section aria-labelledby="who" className="flex flex-col gap-3">
        <Heading id="who" className={h2}>
          Who runs HopIn
        </Heading>
        <p>
          HopIn is a portfolio project run by Mark Onopchenko as an individual,
          not a company. Its code is open source on{" "}
          <Ext href="https://github.com/Onopchenko-Mark/hopin">GitHub</Ext>. For
          any privacy question or request, email <Mail />.
        </p>
      </section>

      <section aria-labelledby="collect" className="flex flex-col gap-3">
        <Heading id="collect" className={h2}>
          What HopIn collects and why
        </Heading>

        <Subheading className={h3}>Your account</Subheading>
        <ul className={list}>
          <li>
            Your name and email address, to identify you and sign you in. Other
            people in HopIn see your name, never your email address.
          </li>
          <li>
            If you sign up with an email address, your password, stored only as
            a bcrypt hash and never in readable form.
          </li>
          <li>A map color picked for you, and when the account was created.</li>
        </ul>

        <Subheading className={h3}>Demo accounts</Subheading>
        <ul className={list}>
          <li>
            &quot;Try the demo&quot; creates a temporary demo account without
            asking for anything about you: no name, email address or password.
            HopIn makes up the rest: a visitor account named Visitor, three
            simulated riders who never move or act, their positions and
            destinations in Toronto, a group you own and drive, a planned route
            and one past trip with its fare split. All of it is fake data.
          </li>
          <li>
            During a demo your browser is not asked for your location and no
            position of yours is sent: you stay at the demo&apos;s starting
            point, which is also what place search and directions send to
            Mapbox. A demo account cannot upload a profile picture. Anything
            else you do in the demo, such as renaming yourself, picking
            destinations, finishing trips or making a test-mode donation, is
            stored like for any account.
          </li>
          <li>
            The demo account, its riders, its group, its destinations and the
            trips only they were on are deleted a few minutes after the
            demo&apos;s 24 hours are up, or right away when you sign out or
            delete the account. Someone who joined a demo group with their own
            account is taken out of it and keeps their account. Any other group
            the demo account came to own passes on as when an account is
            deleted. Trips they were on stay with the demo accounts shown as
            &quot;Deleted user&quot;. A donation made during a demo stays as a
            record of the payment, no longer linked to any account. Like other
            deleted data, a demo can remain in a backup for about two more
            weeks.
          </li>
        </ul>

        <Subheading className={h3}>Google sign-in</Subheading>
        <p>
          If you choose to sign in with Google, Google shares your name, email
          address and profile picture with HopIn (the basic &quot;openid email
          profile&quot; permission). HopIn&apos;s server verifies Google&apos;s
          signed ID token and keeps only your verified email address and, for a
          new account, your name. Your Google profile picture is not stored on
          the server. HopIn asks for no other permission and cannot see anything
          else in your Google account.
        </p>

        <Subheading className={h3}>Profile picture</Subheading>
        <p>
          Optional. An uploaded picture is re-encoded, which drops hidden
          metadata such as the GPS position a photo can carry, scaled down to at
          most 512 by 512 pixels and stored as a file on HopIn&apos;s server, at
          a random, hard-to-guess address that anyone who has it can open. Your
          group and the people on your trips see it. When you upload a new one,
          the old file is deleted a day later, so that night&apos;s backup still
          matches the database.
        </p>

        <Subheading className={h3}>Your location</Subheading>
        <ul className={list}>
          <li>
            Only if you allow it in your browser. While a signed-in HopIn page
            is open, your browser watches your position. While you are in a
            group, it sends the position to HopIn when the page opens or you
            join the group, and whenever you have moved about 15 meters or more.
            Outside a group, nothing is sent and HopIn keeps no position.
          </li>
          <li>
            The server keeps only your latest position: each update replaces the
            one before. The members of your current group see it live on the
            map; nobody else does.
          </li>
          <li>
            It is deleted when you leave your group (also when the group is
            deleted or its owner removes you) and when you sign out, and your
            group&apos;s map stops showing it right away. Otherwise it stays
            until a newer position replaces it or you delete your account, also
            when you close HopIn without signing out or your sign-in expires.
          </li>
          <li>
            A HopIn page that is still open and signed in on another device
            keeps sending its position after you sign out on this one.
          </li>
          <li>
            Your browser does not keep your position after the page closes.
          </li>
          <li>
            When the driver plans a route, it is saved with the group and
            includes the road path from the driver&apos;s position and each
            rider&apos;s pickup point (where they were at that moment) and
            destination. These stay in the route until it is replaced or cleared
            (a new plan or a change of driver) or the group is deleted. A rider
            who leaves the group clears the route, except during a trip in
            progress, which still needs their stops: then the route keeps them
            until it is replaced or cleared.
          </li>
          <li>
            If you are a group&apos;s driver, the direction your device is
            facing or moving is passed on to your group live and not stored.
          </li>
        </ul>

        <Subheading className={h3}>Groups and destinations</Subheading>
        <p>
          HopIn stores which group you are in, when you joined, and whether you
          own the group or drive. Your destination is the place you pick (its
          name, address and coordinates); members of your group see it. You have
          one destination at a time, and it is deleted when you pick another,
          clear it, or leave or are removed from the group. Anyone with the
          group&apos;s join code can join it and then sees the members&apos;
          positions and destinations. The owner can remove members and replace
          the code, after which the old code no longer works.
        </p>

        <Subheading className={h3}>Trips and fare splits</Subheading>
        <p>
          When the driver starts a trip, HopIn records who is on it, the names
          of the stops in order and the distance of each leg. Until the trip is
          finished it also keeps the stops&apos; coordinates and where the
          driver started, to measure the route when it changes; a rider&apos;s
          stops lose their coordinates when they leave the group. When the trip
          is finished it records the gas price, the car&apos;s fuel efficiency
          (also remembered as the driver&apos;s default), extra costs such as
          tolls or parking, which riders did not come, each rider&apos;s share
          and whether it is unpaid, marked paid or confirmed. HopIn moves no
          money: riders pay the driver outside the app. A trip is visible to the
          people on it, and to the group while it is in progress.
        </p>

        <Subheading className={h3}>Donations</Subheading>
        <p>
          Donating is optional and only adds a supporter crown next to your
          name; it unlocks nothing. Payment happens on Stripe&apos;s checkout
          page, so your card details and anything else you enter there go to
          Stripe and never reach HopIn&apos;s servers. HopIn sends Stripe your
          HopIn account id and stores the checkout session id, the amount, the
          currency, the date and a link to your account, and marks you as a
          supporter. While HopIn is a demo, donations run in Stripe&apos;s test
          mode, where no real money moves.
        </p>
      </section>

      <section aria-labelledby="others" className="flex flex-col gap-3">
        <Heading id="others" className={h2}>
          Who else receives data
        </Heading>
        <ul className={list}>
          <li>
            <strong>Mapbox</strong> provides the maps, place search and driving
            directions. Your browser contacts Mapbox directly: it loads map data
            for the area on screen, sends the search text you type along with
            your current position (to list nearby places first). For directions
            it sends your position and the place you pick, to preview the way
            there, and, when the driver plans a route, the coordinates of the
            driver and of every stop. Mapbox also receives the usual request
            data, such as your IP address and browser, and Mapbox&apos;s map
            library sends Mapbox usage events, such as that a map loaded. See{" "}
            <Ext href="https://www.mapbox.com/legal/privacy">
              Mapbox&apos;s privacy policy
            </Ext>
            .
          </li>
          <li>
            <strong>Google</strong>, only if you choose to sign in with Google.
            See{" "}
            <Ext href="https://policies.google.com/privacy">
              Google&apos;s privacy policy
            </Ext>
            .
          </li>
          <li>
            <strong>Stripe</strong>, only if you donate. See{" "}
            <Ext href="https://stripe.com/privacy">
              Stripe&apos;s privacy policy
            </Ext>
            .
          </li>
          <li>
            <strong>Amazon Web Services</strong> hosts HopIn on an AWS Lightsail
            server in the United States (Ohio, us-east-2). The database, picture
            files, backups and logs are all on that server.
          </li>
          <li>
            <strong>Cloudflare</strong> runs the DNS for gohopin.dev, but
            HopIn&apos;s traffic does not pass through Cloudflare. Mail to{" "}
            <Mail /> is forwarded to Mark by Cloudflare Email Routing.
          </li>
        </ul>
        <p>
          HopIn has no analytics, no advertising and no tracking scripts, and
          its fonts are served by HopIn itself. Your data is never sold or
          rented to anyone.
        </p>
      </section>

      <section aria-labelledby="cookies" className="flex flex-col gap-3">
        <Heading id="cookies" className={h2}>
          Cookies and browser storage
        </Heading>
        <p>
          HopIn sets only the cookies sign-in and your appearance choice need
          (over HTTPS the sign-in cookies&apos; names start with __Secure- or
          __Host-), and no tracking or advertising cookies:
        </p>
        <ul className={list}>
          <li>
            <code>next-auth.session-token</code>: an encrypted cookie that keeps
            you signed in. It holds your account id, email address and
            HopIn&apos;s sign-in token and, after a Google sign-in, the name and
            profile picture address Google shared. A sign-in lasts an hour, and
            a demo until it is deleted. The cookie expires a day after you last
            used HopIn, or when the sign-in ends.
          </li>
          <li>
            <code>next-auth.csrf-token</code> protects sign-in against forged
            requests, and <code>next-auth.callback-url</code> remembers where to
            go after signing in. Both end when you close the browser.
          </li>
          <li>
            <code>next-auth.state</code> and{" "}
            <code>next-auth.pkce.code_verifier</code> are set only during a
            Google sign-in, to check that the answer from Google belongs to it,
            and expire after 15 minutes.
          </li>
          <li>
            <code>theme</code> remembers whether you picked System, Light or
            Dark in the Appearance tab of the account window, so pages load in
            it. It holds only that choice and lasts a year.
          </li>
        </ul>
        <p>
          In local storage, Mapbox&apos;s map library keeps a random identifier
          for its usage events (keys starting with <code>mapbox.eventData</code>
          ). Clearing the site&apos;s data in your browser removes it.
        </p>
      </section>

      <section aria-labelledby="logs" className="flex flex-col gap-3">
        <Heading id="logs" className={h2}>
          Server logs and abuse protection
        </Heading>
        <ul className={list}>
          <li>
            The web server in front of HopIn logs each request: your IP address,
            the time, the address requested, the response status, the page you
            came from and your browser&apos;s user agent.
          </li>
          <li>
            HopIn&apos;s API logs the method, address and status of each request
            and how long it took (an address can contain your account, group or
            trip id). The API and the web app also log the details of errors.
            Neither logs IP addresses.
          </li>
          <li>
            Logs are rotated: the server keeps at most three 10 MB log files per
            container and deletes the oldest.
          </li>
          <li>
            To slow down password guessing, failed attempts (a wrong password,
            an unknown group code and the like) are counted per IP address, and
            per account or email address from that IP address. An email address
            is counted under a hash of it, never the address itself. Sign-ups,
            donation checkouts and profile picture uploads count whether they
            succeed or not, and position, destination, route and trip progress
            updates are counted per account. An IPv6 address counts as its /64
            network, the block one device or home usually gets. The counters
            expire after 10 seconds to 15 minutes.
          </li>
          <li>
            An IP address can start at most 5 demos an hour. Demos started are
            counted per IP address in HopIn&apos;s cache (Redis), never in the
            database, and the counter expires after an hour.
          </li>
          <li>
            An IP address can have at most 3 demos running at once. To check
            that, the cache keeps the ids of the demo accounts an IP address
            started under a keyed hash of the address, never the address itself,
            until 24 hours after its latest demo started.
          </li>
        </ul>
      </section>

      <section aria-labelledby="delete" className="flex flex-col gap-3">
        <Heading id="delete" className={h2}>
          How long data is kept and how to delete it
        </Heading>
        <p>
          HopIn keeps your data while your account exists. You can delete your
          account at any time in the Profile tab of the account window (Delete
          account), or by emailing <Mail />. Deleting it immediately:
        </p>
        <ul className={list}>
          <li>
            deletes your account: name, email address, password hash, location,
            fuel efficiency and supporter flag;
          </li>
          <li>
            deletes your destination, and your profile picture file a day later
            (so that night&apos;s backup still matches the database);
          </li>
          <li>
            takes you out of your group. A group you own passes to its
            longest-standing member, preferring real accounts over demo ones, or
            is deleted if you were the last member. If you were the driver, the
            route is cleared and a trip in progress is cancelled;
          </li>
          <li>signs you out on every device.</li>
        </ul>
        <p>What stays:</p>
        <ul className={list}>
          <li>
            Trips you were on, with their fare shares, stay for the other people
            on them, with you shown as &quot;Deleted user&quot;.
          </li>
          <li>
            Donations stay as a record of the payment, no longer linked to any
            account. Stripe keeps its own records.
          </li>
          <li>
            If a trip was in progress, your group&apos;s route keeps your pickup
            point and destination until the route is replaced or cleared, or the
            group is deleted.
          </li>
          <li>Log lines, until they are rotated out.</li>
          <li>
            Backups: every night the database and the picture files are backed
            up on the same server, and backups older than 14 days are deleted
            automatically. Deleted data can therefore remain in a backup for
            about two more weeks.
          </li>
        </ul>
      </section>

      <section aria-labelledby="choices" className="flex flex-col gap-3">
        <Heading id="choices" className={h2}>
          Your choices
        </Heading>
        <ul className={list}>
          <li>
            <strong>Access:</strong> the Profile and Trips tabs of the account
            window show your profile and your trips. Email <Mail /> for a copy
            of everything HopIn holds about you.
          </li>
          <li>
            <strong>Correction:</strong> change your name and profile picture in
            the Profile tab of the account window; email for anything else.
          </li>
          <li>
            <strong>Deletion:</strong> delete your account in the app or by
            email, as described above.
          </li>
          <li>
            <strong>Location:</strong> deny or withdraw location permission in
            your browser and HopIn stops receiving new positions. You can still
            use the app. The last position you shared stays, and your group sees
            it, until you leave the group, sign out or delete your account.
          </li>
          <li>
            <strong>Google:</strong> you can remove HopIn&apos;s access on your
            Google Account&apos;s{" "}
            <Ext href="https://myaccount.google.com/connections">
              third-party connections page
            </Ext>
            .
          </li>
        </ul>
      </section>

      <section aria-labelledby="google" className="flex flex-col gap-3">
        <Heading id="google" className={h2}>
          Google user data
        </Heading>
        <p>
          HopIn&apos;s use and transfer of information received from Google APIs
          adheres to the{" "}
          <Ext href="https://developers.google.com/terms/api-services-user-data-policy">
            Google API Services User Data Policy
          </Ext>
          , including the Limited Use requirements. Data from Google is used
          only to create your account and sign you in. It is not used for
          advertising, not sold, not used to train AI models and not shared with
          anyone.
        </p>
      </section>

      <section aria-labelledby="security" className="flex flex-col gap-3">
        <Heading id="security" className={h2}>
          Security
        </Heading>
        <p>
          All traffic uses HTTPS, and browsers are told to always use it (HSTS).
          Passwords are stored only as bcrypt hashes. The database and the cache
          have no ports open to the internet; the web server in front passes
          requests only to HopIn&apos;s two app containers. No system is
          perfectly secure, so HopIn cannot guarantee that data will never be
          exposed.
        </p>
      </section>

      <section aria-labelledby="children" className="flex flex-col gap-3">
        <Heading id="children" className={h2}>
          Children
        </Heading>
        <p>
          HopIn is not intended for children under 13 and does not knowingly
          collect their data. If you believe a child under 13 has an account,
          email <Mail /> and it will be deleted.
        </p>
      </section>

      <section aria-labelledby="changes" className="flex flex-col gap-3">
        <Heading id="changes" className={h2}>
          Changes to this policy
        </Heading>
        <p>
          When this policy changes, the effective date at the top changes too,
          and significant changes are described on this page. Every past version
          is public in the GitHub repository.
        </p>
      </section>
    </div>
  );
}
