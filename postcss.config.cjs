/**
 * Converts `rem` units to `px` at 16px base so Shadow DOM styles remain
 * immune to host-page `html { font-size: ... }` overrides.
 */
const remToPxPlugin = () => ({
  postcssPlugin: 'webintentos-rem-to-px',
  Declaration(decl) {
    if (decl.value && decl.value.includes('rem')) {
      decl.value = decl.value.replace(/(-?\d*\.?\d+)rem\b/g, (_, num) => {
        const px = parseFloat(num) * 16;
        return `${Number.isInteger(px) ? px : Number(px.toFixed(2))}px`;
      });
    }
  },
});
remToPxPlugin.postcss = true;

module.exports = {
  plugins: [require('tailwindcss'), require('autoprefixer'), remToPxPlugin()],
};
