import { createFileRoute, Link } from "@tanstack/react-router";
import { FineSection, HelpPage } from "@/components/help/help-page";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/privacy")({
  head: () => ({ meta: [{ title: pageTitle("Privacy") }] }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <HelpPage
      current="/privacy"
      eyebrow="Privacy"
      title="What we keep, and why."
      lede="We keep what it takes to make your piece and get it to you. We don't sell it, and we don't run ad trackers."
      updated="2026-12-12"
    >
      <FineSection n={1} title="What we keep">
        <ul>
          <li>Your account: your name and email from the way you signed in.</li>
          <li>What you make: your designs, the pictures you put on them, and your saved pieces.</li>
          <li>Your cart: what's in it.</li>
          <li>
            Your orders: the shipping address, email and phone you gave at checkout, what you
            bought, and the tracking.
          </li>
          <li>
            Your page on the rack, if you publish: your maker name, the pieces you put up, who you
            follow and the cosigns and votes you give.
          </li>
          <li>
            A daily count of the pictures you make, so everyone gets a fair allowance. When you're
            signed out it's kept against a scrambled code that changes every day, not your name.
          </li>
        </ul>
      </FineSection>
      <FineSection n={2} title="Who else sees it">
        <p>
          Only the companies that do part of the job, and only the part they need. Here is each one,
          what it gets, and why.
        </p>
        <ul>
          <li>
            Anthropic, the company behind Claude. Claude sees pictures when you ask it to look your
            piece over or clean a picture up: "Look it over" sends pictures of the finished piece,
            with any photo on it, and "Clean it up" sends a small preview of the picture you
            uploaded. Claude also gets the words you give it: your design chat messages with a short
            description of the design, the idea you type on the start screen (it answers with looks,
            each with a name and a short description), requests for lines to print and print tips,
            the words you type into Find on the rack, and the sentence you write in "Describe your
            store".
          </li>
          <li>
            xAI, the company behind Grok, makes pictures. When you ask the studio for art, it gets
            the words you typed. When you try a piece on, it gets the face photos saved on this
            device and a picture of the piece. If Claude can't answer the design chat, the start
            screen, line ideas, print tips or Find on the rack, xAI gets the same words instead.
            "Describe your store", "Look it over" and "Clean it up" only ever go to Claude.
          </li>
          <li>
            Recraft gets the picture you're cleaning up, to cut the background out, trace it into
            clean lines, or sharpen it.
          </li>
          <li>
            Printful prints and ships your piece. It gets the print files, the piece, size and
            colour, and your name, street address, city, state, ZIP, country, phone and email, to
            work out shipping and send the order. It also gets print files to make the photo
            previews in the studio.
          </li>
          <li>
            Stripe takes your card. We never see or keep your card number. Stripe also gets your
            email and the names and prices of what you bought, and, when we charge sales tax, your
            name, shipping address and phone.
          </li>
          <li>
            The mail service that sends our emails (Google Workspace or Resend) gets your email
            address and what each email says: that your order was placed or shipped, and links for
            your account.
          </li>
          <li>
            Vercel runs the site. It sees every request your browser makes and keeps server logs.
          </li>
          <li>
            Neon holds our database: accounts, designs and the pictures on them, carts, orders and
            addresses.
          </li>
          <li>
            Grok, if you open the site from Grok. Grok signs you in and passes us your Grok
            account's name and email and an id for that account, which we use to make or find your
            account here.
          </li>
          <li>
            Google or X, only if you sign in with one of them. That sign-in goes through Grok's
            sign-in service at auth.grok.me, which passes your name and email from Google or X on to
            us.
          </li>
          <li>
            grok.com. Every page loads the small "Created with Grok" badge from there, so grok.com
            sees that your browser loaded a page, as with any file a site loads.
          </li>
        </ul>
        <p>We don't sell your information, and we don't share it for advertising.</p>
      </FineSection>
      <FineSection n={3} title="Cookies">
        <p>
          One cookie keeps you signed in. The site also remembers small things in your own browser,
          like a photo of you saved for trying pieces on. There are no ad or tracking cookies. Every
          page also loads the small "Created with Grok" badge from grok.com.
        </p>
      </FineSection>
      <FineSection n={4} title="What's public">
        <p>
          Anything you publish to the rack is public: the piece, its name, your maker name, how many
          cosigns it has, and how many times its tag has been scanned in the street. Scans are
          counted per piece per day, with no name attached. Drafts and saved pieces stay private
          until you publish them.
        </p>
      </FineSection>
      <FineSection n={5} title="Deleting it">
        <p>
          To take a piece off the rack, open <Link to="/gallery">Saved pieces</Link> and tap Take it
          off the rack. To have your account and everything in it deleted,{" "}
          <Link to="/contact">write to us</Link> from the email on your account. We keep order
          records only as long as the law needs them for tax and accounting.
        </p>
      </FineSection>
    </HelpPage>
  );
}
