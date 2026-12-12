/**
 * English UI text. All visible strings live in message files (Hindi can be added later
 * as messages/hi.ts with the same keys). Never hardcode UI text inside components.
 */
export const en = {
  home: {
    badge: 'Development preview',
    title: 'Booking platform setup is running',
    subtitle:
      'This placeholder page confirms that the website and the API are installed correctly on this computer. The real booking site is built in later phases.',
    apiDocsLink: 'Open API documentation',
  },
  apiStatus: {
    label: 'API status',
    checking: 'Checking…',
    online: 'Online',
    offline: 'Not reachable. Start it with “npm run dev:api”.',
  },
} as const;

export type Messages = typeof en;
