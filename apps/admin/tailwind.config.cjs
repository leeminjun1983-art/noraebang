const path = require('node:path');

/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [require('@gk/themes/tailwind-preset')],
  content: [path.join(__dirname, 'src/**/*.{ts,tsx}'), path.join(__dirname, '../../packages/ui/src/**/*.{ts,tsx}')],
  theme: { extend: { screens: { xs: '400px' } } },
  future: { hoverOnlyWhenSupported: true },
  plugins: [],
};
