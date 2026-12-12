# DESIGN PRINCIPLES (owner requirement: original, attractive, unique)

## Originality rules (strict)
- No copying of any existing website/app: layout, copy text, images, icons, illustrations, code or brand identity. Inspiration from general UX patterns only.
- Use only assets with clear licences: open-source fonts (e.g. Google Fonts under OFL), open-source icon sets (MIT/ISC/Apache), own-created SVG illustrations/gradients. No stock images unless licence is verified and recorded in `docs/ASSET_LICENSES.md`.
- All marketing/UI copy is written fresh.
- No third-party brand names/logos (Ola, Uber, etc.) anywhere.

## Experience goals
- Mobile-first (most Indian users book on phone), fast, accessible (WCAG AA contrast, keyboard use, focus states).
- Booking in as few steps as possible: from/to → date → passengers → choose vehicle → see itemised fare → book.
- Clear, honest fare breakdown (included vs extra, estimated vs actual).
- Trustworthy feel: verified-business cues, clear contact, clear cancellation policy.
- Each tenant has its own identity: logo, colours, fonts from a curated set, hero text/images, contact details. Theme driven by design tokens (CSS variables) so branding is data, not code.

## Visual direction (Claude proposes 3 original directions in Phase 10 BEFORE building; owner picks one)
Each direction must define: colour palette, typography pairing, corner radius/shadow style, iconography, motion style (subtle, performance-friendly), and a text wireframe of home, booking, fare-quote, and booking-status screens.

## Quality bar
- Lighthouse targets: Performance/Accessibility/SEO >= 90 on mobile for the customer site.
- Dashboards: clean tables, filters, empty states, loading and error states, responsive down to tablet.
- Consistent component library (Tailwind + own components); document it.
- i18n-ready (English now, Hindi later); no hardcoded UI strings.
