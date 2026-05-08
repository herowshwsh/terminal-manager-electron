Electron app icon requirements

Recommended source image:

- Use a square canvas with a 1:1 ratio.
- Preferred size: 1024x1024 px or 2048x2048 px.
- Keep the main logo inside roughly 80% of the canvas to avoid edge clipping in rounded or small icon displays.
- Use a transparent background only if your design needs it. Otherwise use a solid background.

Target files to provide later:

- macOS: `icon.icns`
- Windows: `icon.ico`
- Optional master source: `icon.png`

Suggested workflow:

1. Create a square master image such as `icon.png`.
2. Put it in this folder.
3. Ask Codex to convert and wire it into Electron build config.
