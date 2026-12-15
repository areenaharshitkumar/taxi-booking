import type { PageSlugKey } from '@taxi/shared';

/**
 * Starting texts for the four website pages (owner decision Q-P3-3 / Q-P6-3). Written for this product
 * (original, plain English). They are TEMPLATES, not legal advice: the website shows
 * "Template — get lawyer review before going live" until the Owner marks a page as reviewed.
 *
 * Format: plain text with "## " headings and "- " list items. Never HTML.
 */
export interface TemplateFacts {
  company: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** e.g. "20" or "12.5" */
  advancePercent: string;
}

const missing = {
  phone: '[your phone number]',
  email: '[your email address]',
  address: '[your office address]',
};

function contactLines(f: TemplateFacts): string[] {
  return [
    f.company,
    f.address ?? missing.address,
    `Phone: ${f.phone ?? missing.phone} · Email: ${f.email ?? missing.email}`,
  ];
}

const TEMPLATES: Record<PageSlugKey, (f: TemplateFacts) => { title: string; lines: string[] }> = {
  TERMS: (f) => ({
    title: 'Terms of service',
    lines: [
      '## About these terms',
      `These terms apply when you book a taxi with ${f.company} on this website, by phone or in person. By making a booking you agree to them.`,
      '',
      '## Bookings',
      '- A booking is confirmed only when we confirm it to you by email or phone.',
      '- Please give correct pickup details, travel dates, the number of passengers and a mobile number where we can reach you.',
      '- Fares shown before confirmation are estimates. Tolls, parking, state taxes and other charges are listed separately and can change with the actual route.',
      '',
      '## Advance payment',
      `- We may ask for an advance of ${f.advancePercent}% of the estimated fare to confirm a booking.`,
      '- A UPI or bank payment counts only after we have checked it in our bank or UPI app.',
      '- The balance is paid as agreed when you book.',
      '',
      '## Cancellations',
      'Cancellations follow our cancellation and refund policy, shown on this website.',
      '',
      '## During the trip',
      '- Passengers follow the law and the driver’s reasonable safety instructions.',
      '- Smoking, alcohol and illegal items are not allowed in the vehicle.',
      '- Extra stops, kilometres or hours can be charged at the rates agreed when you booked.',
      '',
      '## Delays',
      'We take reasonable care to be safe and on time. Traffic, weather, road closures and other events outside our control can cause delays.',
      '',
      '## Contact',
      ...contactLines(f),
    ],
  }),

  PRIVACY: (f) => ({
    title: 'Privacy policy',
    lines: [
      '## Who we are',
      `${f.company} runs this taxi service. This page explains which personal information we collect and how we use it.`,
      '',
      '## What we collect',
      '- Your name, mobile number and email address.',
      '- Trip details: pickup and drop places, dates, times and the number of passengers.',
      '- Payment records, such as the UPI or bank reference you give us. We never store card details.',
      '',
      '## Why we use it',
      '- To quote fares, confirm bookings and run your trips.',
      '- To contact you about your booking, for example to share the driver’s details.',
      '- To keep the accounting and tax records the law requires.',
      '',
      '## Who can see it',
      '- Our staff, and the driver assigned to your trip, see what they need for the trip.',
      '- Our booking software provider stores the data for us and does not use it for anything else.',
      '- We do not sell your information.',
      '',
      '## How long we keep it',
      'We keep booking and payment records for as long as accounting and tax rules require. You can ask us to remove your personal details when they are no longer needed for these records.',
      '',
      '## Your choices',
      'You can ask to see, correct or delete your personal information by contacting us.',
      '',
      '## Contact',
      ...contactLines(f),
    ],
  }),

  CANCELLATION: (f) => ({
    title: 'Cancellation and refund policy',
    lines: [
      '## Before you pay an advance',
      'You can cancel your booking free of charge.',
      '',
      '## After you pay an advance',
      '- If you cancel, the advance is not refunded.',
      '- If we have to cancel your booking, we refund the full advance.',
      '- In special cases we may decide to refund more. The reason is recorded.',
      '',
      '## How to cancel',
      `Use the link in your booking email, or call us at ${f.phone ?? missing.phone}.`,
      '',
      '## Refunds',
      'Refunds are paid back by UPI or bank transfer. We tell you when a refund has been sent.',
      '',
      '## Contact',
      ...contactLines(f),
    ],
  }),

  ABOUT: (f) => ({
    title: 'About us',
    lines: [
      `## About ${f.company}`,
      `${f.company} provides taxis for local trips, airport and railway station transfers, and outstation journeys.`,
      '',
      '## Why travel with us',
      '- Well-kept vehicles.',
      '- Experienced drivers who know the routes.',
      '- Clear fares: tolls and other charges are shown separately.',
      '',
      '## Contact us',
      ...contactLines(f),
    ],
  }),
};

export function pageTemplate(
  slug: PageSlugKey,
  facts: TemplateFacts,
): { title: string; body: string } {
  const { title, lines } = TEMPLATES[slug](facts);
  return { title, body: lines.join('\n') };
}
