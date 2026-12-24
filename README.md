# Search Navigator for Google

A Chrome extension for moving through Google Search from the keyboard.

## Shortcuts

They work on Google Search pages when you aren't typing in a field.

| Key | Action |
|-----|--------|
| `↑` / `↓` | Select a result |
| `Enter` | Open the selected result |
| `Cmd`/`Ctrl` + `Enter` | Open the selected result in a new tab |
| `←` / `→` | Previous or next page of results |
| `A` | All |
| `I` | Images |
| `V` | Videos |
| `N` | News |
| `W` | Web links only, without AI Overview |
| `M` | Maps |
| `S` | Shopping, where Google offers it |
| `B` | Books |
| `F` | Google Finance start page |
| `O` | AI Mode |

Click the toolbar icon, or press `Alt` + `G` (`Option` + `G` on a Mac), to see the list on the page. Change that shortcut at `chrome://extensions/shortcuts`.

## Install from source

1. Clone this repository
2. Open `chrome://extensions` and turn on **Developer mode**
3. Click **Load unpacked** and select this folder

## Privacy

The extension runs only on Google Search pages. It asks for no permissions, stores nothing and sends nothing.

## Tests

`npm install` and `npm test` (only needed for development, leave `node_modules` out of the store upload).

GitHub also runs `npm run test:browser` on every pull request: it loads the extension in Chromium and presses real keys. See `.github/workflows/test.yml` for what it needs.
