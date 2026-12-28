# HTML Scroll Memory

Remember where you stopped reading in each HTML file in your vault, and return there when you switch tabs or reopen it.

This is an add-on for the [Embed HTML](https://github.com/mnaoumov/obsidian-embed-html) plugin, which displays `.html` files inside Obsidian. Without it, an HTML file jumps back to the top whenever you switch to another tab or open another file.

## Features

Your reading position is restored when you:

- switch to another tab and back
- open another file in the same tab and come back
- close the tab and open the file again
- restart Obsidian
- rename or move the file, or its folder

If the page layout changed in the meantime, for example because you collapsed a sidebar, the plugin returns to the same paragraph rather than the same pixel offset.

There is nothing to configure.

## Requirements

- Obsidian 1.16.2 or later, on desktop
- The [Embed HTML](https://github.com/mnaoumov/obsidian-embed-html) plugin, installed and enabled. Tested with version 2.10.0.
- Embed HTML's setting for isolating HTML files must be off, which is its default. An isolated page doesn't let other plugins read its scroll position.

## Limitations

- Only HTML files opened in their own tab are supported, not HTML embedded in a note with `![[file.html]]`.
- Only the scroll position of the page itself is remembered, not that of scrollable areas inside it.
- The plugin relies on how Embed HTML builds its view, so an Embed HTML update can break it. If that happens, please [open an issue](https://github.com/PHChenGit/html-scroll-memory/issues).

## Privacy

The plugin makes no network requests and doesn't change your files. Reading positions are kept in Obsidian's local storage on your device, so they don't sync between devices.

## Manual installation

1. Download `main.js` and `manifest.json` from the [latest release](https://github.com/PHChenGit/html-scroll-memory/releases/latest).
2. Put both files in `<your vault>/.obsidian/plugins/html-scroll-memory/`.
3. In Obsidian, open **Settings → Community plugins**, refresh the list, and turn on **HTML Scroll Memory**.

## Development

The plugin is plain JavaScript with no build step: `main.js` is the source.

To release a version, update `version` in `manifest.json`, add it to `versions.json`, then push a tag with the same number. A GitHub Actions workflow creates the release.

## License

See [LICENSE](LICENSE).
