<div align="center">
  <img src="app/favicon.svg" width="72" height="72" alt="">
  <h1>DestructWar Image Studio</h1>
  <p>Batch convert, resize, compress and strip metadata from PNG, JPEG, WebP and AVIF images without uploading them.</p>
  <p><a href="https://destructwar.github.io/destructwar-image-studio/"><strong>Open the tool</strong></a> &nbsp;|&nbsp; <a href="#use">How to use it</a> &nbsp;|&nbsp; <a href="CHANGELOG.md">Changelog</a></p>
</div>

![Comparing the original with the result](docs/screenshots/convert.png)

## What it does

| | |
|---|---|
| **Convert** | PNG, JPEG, WebP and AVIF, one image or a whole batch |
| **Compress** | Quality slider with a live before and after view. PNG can be reduced to a palette |
| **Resize** | Fit inside a box, by percentage or to an exact size |
| **Metadata** | See what a photo reveals, such as location, camera and serial number |
| **Clean copies** | Remove metadata without touching the pixels, so there is no quality loss |
| **Batch** | Save everything as one ZIP file |

## Install

Nothing to install. [Open the tool](https://destructwar.github.io/destructwar-image-studio/) in a current browser. The automated tests run in Chromium based browsers such as Chrome and Edge. Firefox and Safari are not part of them.

To run your own copy you need [Node.js](https://nodejs.org) 22 or newer:

```sh
git clone https://github.com/DestructWar/destructwar-image-studio.git
cd destructwar-image-studio
npm start
```

Then open the address shown in the terminal. The `app` folder is a complete static site and can be hosted anywhere.

## Use

1. Drop images on the page.
2. Choose a format, quality and size. The settings apply to every image in the list.
3. Drag the divider to compare the result with the original.
4. Open **Metadata** to inspect or clean an image without converting it.

![A photo that contains a location](docs/screenshots/metadata.png)

## Limits

- Up to 150 MB and 100 megapixels for each image.
- WebP output needs a browser that can encode it, such as Chrome, Edge or Firefox.
- Animated images are converted as a single frame.
- AVIF encoding is slow for large images.

## Privacy

Everything runs in your browser. The page makes no request outside its own origin, which a Content Security Policy enforces. It has no account, cookie, analytics or storage. Details are in [SECURITY.md](SECURITY.md).

## Development

```sh
npm install        # type checker for development only
npm test           # unit tests and browser tests, need Chrome or Edge
npm run typecheck
npm run screenshots
```

Plain ES modules without a build step. `app/lib` holds the logic, `app/ds` the shared DestructWar design system, and `test` the tests.

## License

[MIT](LICENSE). AVIF output uses the unchanged encoder from [`@jsquash/avif`](app/vendor/avif) (Apache-2.0), which packages libavif. The bundled Onest and JetBrains Mono fonts are under the [SIL Open Font License](app/ds/fonts).
