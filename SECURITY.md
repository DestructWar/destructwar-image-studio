# Security

## Reporting a vulnerability

Please use **Security > Report a vulnerability** on this repository to open a private report. Do not open a public issue for security problems. Include the version, the steps to reproduce and the impact you see.

Only the latest release receives fixes.

## Design

- The tool is a static page. It has no server component, account, cookie or storage.
- A Content Security Policy limits scripts, styles, fonts and connections to the page origin.
- Image headers are parsed with checked lengths and offsets. Hostile EXIF data is part of the tests.
- Converted files are encoded from pixels, so they cannot carry the original metadata.
- ZIP entry names cannot leave the target folder.
