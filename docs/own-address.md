# Your own web address

Put your booking pages at an address of your own, such as `book.yourname.com`. Guests book, move and cancel there, and new links and emails use it.

This is on the hosted app when your plan includes it. A server you host yourself already runs on its own address, so it only needs this when several owners share it. See [self-hosting](self-hosting.md#owners-own-web-addresses).

## What you need

- A web address you own, with a name in front, such as `book.yourname.com` or `meet.yourname.com`. The bare `yourname.com` can't be used.
- A way in to where its DNS is managed. That's usually where you bought it.

## Set it up

1. Open **Settings** and find **Your own web address**. Type the address in small letters and choose **Add address**.
2. You get two records. Add both where your address is managed.

   | Type | Name | Value | Why |
   | --- | --- | --- | --- |
   | CNAME | `book.yourname.com` | shown in Settings | Sends visitors to your booking pages |
   | TXT | `_booking-check.book.yourname.com` | shown in Settings | Proves the address is yours |

3. Wait. It goes live by itself once both records are seen and the certificate is ready, often within an hour. **Check now** looks straight away.

Until it's live, nothing changes for your guests.

### Where to add the records

Most providers ask for only the first part of the name. For `book.yourname.com` that's `book` for the CNAME record and `_booking-check.book` for the TXT record.

- **Cloudflare.** Open your site, then **DNS** and **Records**, and choose **Add record**. Set the CNAME record to **DNS only**, with the cloud grey.
- **GoDaddy.** Open **My Products**, choose **DNS** next to your domain, then **Add New Record**.
- **Namecheap.** Open **Domain List**, choose **Manage**, then **Advanced DNS** and **Add New Record**.
- **Squarespace Domains.** Open **Domains**, choose your domain, then **DNS** and **DNS Settings**, and **Add record**.
- **Others.** Look for "DNS records" or "zone editor" in their help pages.

If your provider has a CAA record that names who may issue certificates, it has to allow the one in use here, or the certificate can't be made. Most addresses have none.

## What your guests see

- Your page is at `book.yourname.com`, and an event type at `book.yourname.com/intro`. Your handle is left out. A link can't end in `privacy`, `terms` or your handle, because those open other pages there.
- Booking, moving, cancelling, single-use links, the waitlist and your forms all stay on your address.
- Links you sent before keep working on the app's own address, for good.
- Emails still come from the app's sender. Your address is only where the links go.

## What stays on the app's address

- Your dashboard, sign-in and your AI's connection. Nobody can sign in on your address.
- Team pages and polls.
- The [embed](embed.md) on your website works with either.

## If it stops working

The app looks at your address once a day. If the CNAME record is gone, your pages stop opening there, new links and emails go back to the app's own address, and you get one email. Put the record back and your address returns by itself. After 7 days without it, the address is removed.

An address still waiting for its records after 7 days is removed too. You can add it again.

## Removing it

Choose **Remove** in Settings. Links that used your address stop working, and links on the app's address keep working. Someone else can only use the address after proving it's theirs with their own TXT record, so leaving your old records in place gives nothing away. Remove them anyway when you're done.

## With your AI

`get_custom_domain` shows where it stands and the records. `set_custom_domain` adds an address and `remove_custom_domain` takes it away. Both ask you first. See [Connect your AI](mcp.md).
