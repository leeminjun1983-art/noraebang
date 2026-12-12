/**
 * Tailwind preset shared by the web and admin apps.
 * Every value points at a CSS custom property generated from the skin definitions
 * (packages/themes/src/skins.ts), so components never hard-code skin-specific values.
 */
const color = (name) => `rgb(var(--gk-color-${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  theme: {
    extend: {
      colors: {
        canvas: color('canvas'),
        surface: color('surface'),
        'surface-alt': color('surface-alt'),
        line: color('line'),
        fg: color('fg'),
        muted: color('muted'),
        primary: color('primary'),
        'on-primary': color('on-primary'),
        'primary-text': color('primary-text'),
        accent: color('accent'),
        'on-accent': color('on-accent'),
        danger: color('danger'),
        'on-danger': color('on-danger'),
        success: color('success'),
        warning: color('warning'),
        focus: color('focus'),
        'lyric-active': color('lyric-active'),
        'lyric-inactive': color('lyric-inactive'),
      },
      fontFamily: {
        sans: 'var(--gk-font-sans)',
        display: 'var(--gk-font-display)',
        mono: 'var(--gk-font-mono)',
      },
      borderRadius: {
        'skin-sm': 'var(--gk-radius-sm)',
        'skin-md': 'var(--gk-radius-md)',
        'skin-lg': 'var(--gk-radius-lg)',
        'skin-pill': 'var(--gk-radius-pill)',
      },
      boxShadow: {
        'skin-sm': 'var(--gk-shadow-sm)',
        'skin-md': 'var(--gk-shadow-md)',
        'skin-lg': 'var(--gk-shadow-lg)',
        'skin-glow': 'var(--gk-shadow-glow)',
      },
      transitionDuration: {
        fast: 'var(--gk-motion-fast)',
        normal: 'var(--gk-motion-normal)',
        slow: 'var(--gk-motion-slow)',
      },
      transitionTimingFunction: {
        skin: 'var(--gk-motion-ease)',
      },
      spacing: {
        'skin-gap': 'var(--gk-space-gap)',
        'skin-pad': 'var(--gk-space-pad)',
        'skin-pad-lg': 'var(--gk-space-pad-lg)',
      },
    },
  },
};
