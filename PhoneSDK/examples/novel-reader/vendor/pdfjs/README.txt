PDF.js 5.4.624, from the official pdfjs-dist npm package.
https://github.com/mozilla/pdf.js
https://www.npmjs.com/package/pdfjs-dist/v/5.4.624

The legacy/build/pdf.mjs and legacy/build/pdf.worker.mjs are renamed to pdf.js
and pdf.worker.js so App resource servers recognize the JavaScript MIME type.
Local change in pdf.js: getPdfFilenameFromUrl checks the decoded basename
with pdfRegex instead of calling test on a string. A path ending in just
".pdf" falls back to the default filename. The worker, cmaps directory and
Apache-2.0 LICENSE are unmodified.
This reader extracts text only;
it does not render PDF pages, evaluate embedded scripts, or use PDF forms.
getDocument is configured with isEvalSupported:false and useWasm:false.
Resources are bundled locally; no CDN or online conversion service is used.
