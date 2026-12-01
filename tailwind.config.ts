import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'Inter',
          'Helvetica',
          'Arial',
          'sans-serif',
        ],
      },
      boxShadow: {
        widget: '0 12px 32px -4px rgba(15, 23, 42, 0.18), 0 4px 12px -2px rgba(15, 23, 42, 0.08)',
        launcher: '0 8px 24px -4px rgba(79, 70, 229, 0.42), 0 2px 8px -2px rgba(15, 23, 42, 0.16)',
      },
    },
  },
  plugins: [],
};

export default config;
