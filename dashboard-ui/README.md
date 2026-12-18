# Dashboard UI

The dashboard and Copilot app Canvas use the same HTML, JavaScript, CSS and native history reader in [`.github/extensions/copilot-cost`](../.github/extensions/copilot-cost). Edit those sources, not the generated files. Build from the repository root:

```sh
npm run build:ui
```

The build copies the assets to `dashboard-ui/dist/`. Run `npm run build` for reader changes, and reload extensions in the Copilot app for Canvas changes.
