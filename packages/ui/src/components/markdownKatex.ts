// KaTeX writes each formula twice, as MathML for assistive technology and as
// HTML for the eye, and only its stylesheet hides the MathML copy and lays out
// the HTML one. Importing it here brings it into KaTeX's own lazy chunk, so a
// host gets it without importing it and pays for it only once some markdown
// has math. The build keeps this a bare import of the katex package, so the
// host's bundler resolves the fonts relative to that sheet.
import 'katex/dist/katex.min.css'

export { math } from '@streamdown/math'
