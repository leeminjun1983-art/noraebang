import layoutMedia from './postcss-layout-media.cjs';
import media from './src/shell/layout-media.json' with { type: 'json' };

export default {
  plugins: [
    // First: the screen-size names of src/shell/layout-media.json become real media conditions.
    // Imported here (not named by a string) because the build (Turbopack) bundles this file; Next's
    // webpack mode would need a string. After changing layout-media.json, restart `next dev`.
    [layoutMedia, { media }],
    'tailwindcss',
    'autoprefixer',
  ],
};
