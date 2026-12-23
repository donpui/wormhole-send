# Wormhole Send security review

Reviewed on 23 December 2026. Source references correspond to commit `b9678ac`, including QR code sharing.

## Status

Updated on 23 December 2026, after the fixes. The findings below describe the app as it was reviewed.

| Finding | Status |
| --- | --- |
| 1. Links selecting servers | Fixed. A link's servers are used only to receive that link. Custom servers and servers on this computer need a click, unless this computer's servers are already selected. |
| 2. Memory use | Partly fixed. The relay connection stops when more data arrives than the offered size allows. Mailbox messages have no limit, and browsers without a save dialog still collect the file before downloading it. |
| 3. Spellchecking | Fixed with `spellcheck="false"`. The other suggested attributes were left out because they get in the way of writing. |
| 4. Long filenames | Fixed. The middle is shortened and the ending always shows. There is no warning about executable files. |
| 5. Credentials in server URLs | Accepted. The receiver needs the same address, so links have to include it. |
| 6. Docker ports | Fixed. |
| 7. `elliptic` advisory | Transfers no longer use `elliptic`, but `web-spake2-js` still installs it, so `bun audit` still reports it. The library's own Ed25519 code replaces it. That code is not constant-time and has not been independently audited. |
| 8. Leftover transfer details | Fixed. |
| Delivery reliability | Fixed where the browser has a save dialog. Other browsers don't tell the page whether a download reached the disk. |

## Assessment

The review identified **four medium-severity and four low-severity security findings**, plus one delivery reliability issue. Address the medium-severity findings before recommending the app for passwords or sensitive documents. Start with server consent because two separate flows reproduced an unintended connection attempt.

The review covered the browser app, transfer code, dependency lockfile, production build, GitHub Pages workflow and local Docker configuration. It included local tests with simulated peers and mocked browser events. Live infrastructure testing and a formal cryptographic audit were outside scope.

## Verification

| Check | Result |
| --- | --- |
| `bun run test` | All 30 tests passed, including wrong codes, corrupted transfers, cancellation and QR generation. |
| Production build | Vite built successfully in memory. The generated HTML included a Content Security Policy and `no-referrer`. |
| `bun audit` | One low-severity advisory for `elliptic@6.6.1`. |
| Server consent | Two local tests with a mocked WebSocket recorded unintended connection attempts. No external server was contacted. |
| File save failure | A simulated disk write failure left the sender reporting success. |

The consent and disk failure checks were separate from the 30 automated tests. The remaining findings come from source and configuration review or the dependency audit.

## Medium severity

### 1. A shared link can select a server without confirmation

The [automatic receive callback](../web/main.js#L389) waits for the tab to become visible and then submits the current form. It can outlive the link that scheduled it. Separately, [server selection](../web/servers.js#L42) gives a link's settings priority over saved settings for [outgoing transfers](../web/main.js#L174) as well as incoming ones.

Two cases reproduced locally with mocked browser events and sockets.

- A pending automatic receive used a replacement link's custom mailbox when the tab became visible, without a confirmation click.
- Starting an unrelated send while a custom receive link was pending used the link's mailbox.

An unintended server could learn the user's IP address and connection timing. These tests showed no disclosure of message or file contents.

**Recommendation.** Keep linked servers scoped to the specific incoming transfer. Cancel pending callbacks when the link or view changes and recheck the selected destination immediately before connecting. Require confirmation for custom and localhost destinations supplied by links. Add regression tests for both cases.

### 2. Incoming data can exhaust browser memory

The [relay queue](../src/transit.js#L71), [mailbox deduplication set](../src/rendezvous.js#L152) and [pending protocol messages](../src/wormhole.js#L372) have no aggregate limits. The 16 MiB record limit applies to individual records. The [download fallback](../web/save.js#L53) also retains all file parts until the transfer finishes.

A fast or malfunctioning peer or server can overwhelm a slow device. Large legitimate transfers can also exhaust resources on devices without streaming saves. [MDN describes the buffering limitations of WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket).

**Recommendation.** Limit queued bytes, message counts and mailbox message sizes. Close connections that exceed the limits, add idle timeouts and check the offered file size against a safe fallback limit before accepting a buffered download.

### 3. Browser spellchecking may expose plaintext messages

The [message textarea](../web/index.html#L50) leaves spellchecking to browser defaults. Depending on user settings, a cloud spelling service may receive text before encryption. The [code field](../web/index.html#L83) already disables spellchecking. [MDN recommends disabling it for sensitive fields](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/spellcheck).

**Recommendation.** Add these attributes to the message textarea and verify them in the production HTML. Browser and keyboard settings can still affect how input is handled.

```html
spellcheck="false"
autocomplete="off"
autocorrect="off"
autocapitalize="none"
```

### 4. A long filename can conceal its extension

[Filename sanitization](../web/save.js#L22) removes path separators and directional control characters. The [offer screen](../web/style.css#L165) limits the displayed name to four lines, which can hide the final extension before the recipient accepts a file.

**Recommendation.** Display the final extension separately, allow inspection of the full filename and warn about executable file types. Verify that the extension remains visible on narrow screens and at high zoom.

## Low severity

### 5. Custom server URLs can disclose credentials

[Server preferences](../web/servers.js#L127) persist complete custom URLs in local storage. [Link serialization](../web/servers.js#L47) includes those URLs in [copied links and QR codes](../web/main.js#L346). A sample query token survived serialization. Anyone receiving the link or scanning the QR code could read such a token.

**Recommendation.** Reject embedded credentials. Keep authentication secrets separate from shareable addresses and warn before storing or sharing URLs containing query parameters.

### 6. Local Docker services listen beyond loopback by default

The [Compose configuration](../docker-compose.yaml#L4) publishes ports without a host address. [Docker publishes these ports on all host addresses by default](https://docs.docker.com/engine/network/port-publishing/). Actual reachability depends on host networking and firewall rules.

**Recommendation.** Bind the development services to loopback unless network access is intentional.

| Service | Suggested port mapping |
| --- | --- |
| Mailbox WebSocket | `127.0.0.1:4000:4000` |
| Relay TCP | `127.0.0.1:4001:4001` |
| Relay WebSocket | `127.0.0.1:4002:4002` |

### 7. A cryptographic dependency has an open advisory

The pinned [web-spake2-js dependency](../bun.lock#L126) pulls in [elliptic 6.6.1](../bun.lock#L62). At review time, [GitHub advisory GHSA-848j-6mx2-7j84](https://github.com/advisories/GHSA-848j-6mx2-7j84) listed low severity and no patched version. The dependency alert alone does not establish that an app transfer can be compromised.

**Recommendation.** Track the advisory and evaluate an independently reviewed, maintained implementation compatible with Magic Wormhole. Retain the security disclaimer and verify interoperability with Python peers before migrating.

### 8. Transfer details remain in hidden page elements

The [share controls](../web/main.js#L128) hide the code and close the QR dialog. [Returning home](../web/main.js#L157) leaves previous message text, codes and QR path data in the document. These values remain accessible to scripts with access to the page.

**Recommendation.** Clear received text, codes, QR paths and transfer status details when leaving a completed or cancelled transfer. Preserve a draft only when the user needs it for a retry.

## Delivery reliability

### The sender can see “Sent” after a failed save

The [receiver acknowledges the file](../src/recv.js#L215) when the chunk iterator finishes. The [save routine](../web/save.js#L17) may still need to write the final batch and [close the file](../web/save.js#L45). In a local transfer with a simulated disk failure, the receiver's first write failed while the sender returned `OK: true`.

**Recommendation.** Where the browser exposes a writable stream, flush the last batch and complete the save before acknowledging success. For browser-managed downloads, distinguish transfer completion from a confirmed disk save. Add tests for failures during the final write and close.

## Existing safeguards

- The app uses [browser cryptographic randomness](../src/crypto.js) and renders [received messages as text](../web/main.js#L266).
- [Share links](../web/main.js#L346) keep codes in the URL fragment. [QR generation](../web/qr.js) runs locally.
- The [production build](../vite.config.js) adds a Content Security Policy and restricts Trusted Types policies. The app self-hosts fonts and includes no analytics scripts.
- File transfers require recipient acceptance and apply [filename sanitization](../web/save.js#L22).
- The [deployment workflow](../.github/workflows/pages.yml) pins actions and limits publishing permissions to the deploy job.
- The [privacy page](../web/index.html#L147) discloses the lack of an independent cryptographic audit.
