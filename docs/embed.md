# Add booking to your website

Guests can book without leaving your site. Open **Event types**, choose **…** on an event type, then **Add to your site**. For your whole page, open **Settings** and choose **Add to your site** under **Booking page**. Copy the code and paste it into your site's HTML.

There are three styles. Each one loads one small script from this server, and needs no build step.

## On the page

The booking page sits inside yours and grows to fit.

```html
<div data-booking-inline="/your-handle/intro"></div>
<script src="https://YOUR-SERVER/embed.js" async></script>
```

## Popup

Any button or link with `data-booking-popup` opens booking over your page. Guests close it with the close button, by clicking outside it, or with Escape.

```html
<button data-booking-popup="/your-handle/intro">Book a time</button>
<script src="https://YOUR-SERVER/embed.js" async></script>
```

## Floating button

A button stays in the bottom right corner. Change its words with `data-label`, its colour with `data-color`, and the colour of its words with `data-text-color`. With your own button colour set in **Settings** under **Branding**, the code you copy already has both.

```html
<script src="https://YOUR-SERVER/embed.js" data-button="/your-handle/intro" data-label="Book a time" data-color="#14597a" data-text-color="#ffffff" async></script>
```

## Good to know

- Use `/your-handle` for your whole page, or `/your-handle/<event>` for one event type.
- Use `/your-handle/form/<name>` for a [form](routing-forms.md). Copy its code from **Forms**. Visitors go on to book in the same place. If a rule sends them to another site, a **Continue** button opens it in the whole window.
- The page follows the language of the guest's browser, when it's [one you have](languages.md). To choose it yourself, add `?lang=de` to the end of the address.
- You can use several styles on one page. Pasting the script more than once is fine.
- Your logo and colours show on the booking page inside your site too.
- The booking page follows the guest's light or night mode, and fits phones.
- Links that leave the booking page, like the guest's link to move a booking, open in a new tab.
- If an event type sends guests to your own page after booking, the embedded page shows a **Continue** button that opens it in the whole window, never inside the frame.
- Only the public booking pages can be shown inside other sites. The dashboard, sign-in, single-use links and guests' booking pages can't.
