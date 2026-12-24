---
name: Wormhole Send
description: Two full-screen sides, each in one solid colour, and the lining of a security envelope wherever data is encrypted.
colors:
  blue: "#1d49c7"
  green: "#0f7050"
  red: "#c42318"
  sheet: "#ffffff"
  ink: "#111111"
  on-colour: "#ffffff"
  alarm: "#b31d12"
  blue-dark: "#1b3a94"
  green-dark: "#0b5540"
  red-dark: "#96231a"
  sheet-dark: "#1c1c1c"
  ink-dark: "#f3f3f3"
  backdrop: "rgb(0 0 0 / .65)"
typography:
  display:
    fontFamily: "Atkinson Hyperlegible Next Variable, system-ui, sans-serif"
    fontSize: "clamp(2.5rem, 7.5vw, 6rem)"
    fontWeight: 750
    lineHeight: 1
    letterSpacing: "-0.03em"
  panel-title:
    fontSize: "clamp(2.5rem, 7.5vw, 6.5rem)"
    fontWeight: 750
    lineHeight: 1
    letterSpacing: "-0.03em"
  headline:
    fontSize: "clamp(2.25rem, 6vw, 4.75rem)"
    fontWeight: 750
    lineHeight: 1.05
    letterSpacing: "-0.025em"
  link-headline:
    fontSize: "clamp(2.5rem, 4.75vw, 4.25rem)"
  dialog-title:
    fontSize: "1.5rem"
  title:
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.3
  lead:
    fontSize: "1.1875rem"
  body:
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.5
  small-title:
    fontSize: "2rem"
  link:
    fontSize: "1rem"
rounded:
  base: "4px"
components:
  button-primary:
    backgroundColor: "{colors.on-colour}"
    textColor: "{colors.blue}"
    rounded: "{rounded.base}"
    padding: "0 1.375rem"
    height: "3.25rem"
  button-quiet:
    textColor: "{colors.on-colour}"
    rounded: "{rounded.base}"
    height: "3.25rem"
---

# Wormhole Send design

## Overview

Send and Receive share the first screen, and a transfer then takes all of it. Each side of a transfer has its own solid colour, and the printed lining of a security envelope shows what the servers see. It is serious, plain, and short. It must not resemble OpenAI.

## Colors

Colour says where you are: **blue sends, green receives, red has failed**. A finished transfer keeps its side's colour and adds a tick. The privacy panel and the servers dialog are neutral. Words, and an icon for results, always repeat what colour says.

Colours follow the device's light or dark setting; dark deepens every colour. There is no switch. Each section sets `--bg` and `--fg`, and components use only those two, so a control looks right on any panel.

## Typography

One family, Atkinson Hyperlegible Next, self-hosted. It is drawn so that similar characters stay distinct, which matters when a code is read aloud. The code and the percentage are the largest things on the page. The transfer speed sits under the percentage at the size of ordinary status text.

## Layout

Send and Receive fill the first screen with all their fields, side by side, and stack below 46rem. Nothing needed to start may require scrolling, down to a 320 by 568 screen. Privacy opens as its own page from the footer, with a Back link. A transfer replaces everything with one full screen. Opened from a shared link, Receive comes first.

## Elevation & Depth

Flat. No shadows. Colour separates panels.

## Shapes

4px corners on controls. Panels run edge to edge.

## Components

- **Bar.** Sticky, continuing the colours beneath it: name, the Servers button, which shows the current servers when there is room, and EN | LT, with the current language filled in.
- **Footer.** Small Privacy and GitHub links, always visible on the first screen. The Servers button, the language switch, and the footer are hidden during a transfer. The QR code opens in a dialog, always dark on white so cameras can read it.
- **Lining.** The basketweave tint, drawn through a CSS mask in the panel's text colour. It fills the screen from left to right as bytes move, with the numbers on a solid plate.
- **Buttons.** One filled button per step, outlined ones for alternatives.
- **Keep-open notice.** Filled block with a warning icon, shown to both sides while waiting or moving data, because closing the tab ends the transfer.
- **Direct transfers.** A checkbox in the servers dialog, off by default, with its trade-offs in an expandable list rather than a tooltip, so touch and keyboard users can read them.
- **Word list.** White popover under the code field with up to five words, in the panel's colour. The chosen one is inverted.
- **Field error.** A white block with red text and an icon, readable on every panel.

## Do's and Don'ts

- Do use the lining only where data is encrypted. It is never decoration.
- Do keep each colour to its one meaning.
- Don't use colour without words that say the same.
- Don't add locks, shields, or illustrations.
- Don't claim more privacy than the code provides. Servers can still see IP addresses, timing, and rough sizes.
