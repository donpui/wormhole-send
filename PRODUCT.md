# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
People without technical knowledge who need to send something private (a document, a photo, a password) to one person they know. The other half of the audience is that person, who often meets the product for the first time by opening a shared link, on a phone as often as on a computer.

## Product Purpose
Send one file or one message directly to another person, end-to-end encrypted, without an account. It succeeds when both people finish without needing an explanation and understand why nobody else could read what was sent.

## Positioning
A short code said or sent to the other person opens a connection that works once. The servers in between only see encrypted data, and nothing is left stored for later.

## Operating Context
Both people are present at the same time and keep the page open until the transfer ends. The code travels by voice or by another app. The same codes work with the Python `wormhole` command.

## Capabilities and Constraints
- One file or one message per code. Folders and several files must be zipped first.
- Static site on GitHub Pages. No backend, analytics, or third-party requests; fonts are self-hosted. The one exception is a STUN server, asked only when both people turned on direct transfers.
- The receiver sees the name and size, then accepts or declines. A link carries the code and the servers and starts receiving at once; links with custom servers wait for a click.
- English and Lithuanian. Code words follow the page's language.
- Servers can be switched between Least Authority, Magic Wormhole, this computer, and custom addresses; both people need the same ones.
- Public servers limit connections, so "can't reach the server" must suggest waiting.
- `web-spake2-js` has no security audit. Do not claim audited, certified, or unbreakable security.

## Brand Commitments
- Name: Wormhole Send (renamed from Wormhole Pass, December 2026). No logo exists.
- User requirements (December 2026): trustworthy rather than playful; a solid, privacy-related palette; no hole-and-paper illustration; desktop and mobile; colours follow the device's light or dark setting, with no switch. The user likes OpenAI's restraint but the product must not resemble OpenAI. They then chose a full-screen feed with one colour per side, over a purely monochrome page.
- The page links to the GitHub repository and explains the protocol and the servers in use.

## Evidence on Hand
No testimonials, user numbers, audits, or press. None may be invented.

## Product Principles
1. Send and Receive, with their fields, are both on the first screen without scrolling.
2. Say why it is private in plain words, at the moment it matters.
3. Remove anything that does not help finish the transfer.
4. Never claim more security than the product has.

## Accessibility & Inclusion
Usable by keyboard and screen reader, at 320px width, and with reduced motion. WCAG AA contrast in both themes.
