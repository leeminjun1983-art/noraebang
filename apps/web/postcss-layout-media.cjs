/**
 * Expands `@media (--gk-<name>)` with the condition of that name in src/shell/layout-media.json
 * (handed over by postcss.config.mjs as the `media` option), so that every stylesheet and the
 * code use the same screen-size switches. An unknown name stops the build instead of leaving a
 * condition that never matches.
 */
const TOKEN = /\(--gk-([a-z0-9-]+)\)/g;

function expand(params, media, fail) {
  return params.replace(TOKEN, (_match, name) => {
    const query = media[name];
    if (typeof query !== 'string') throw fail(`Unknown layout media "--gk-${name}" (see src/shell/layout-media.json)`);
    return query;
  });
}

const plugin = (options = {}) => {
  const media = options.media;
  if (!media || typeof media !== 'object') throw new Error('postcss-layout-media: the `media` option (src/shell/layout-media.json) is missing');
  return {
    postcssPlugin: 'gk-layout-media',
    AtRule: {
      media(rule) {
        if (rule.params.includes('(--gk-')) rule.params = expand(rule.params, media, (message) => rule.error(message));
      },
    },
  };
};
plugin.postcss = true;
plugin.expand = expand;

module.exports = plugin;
