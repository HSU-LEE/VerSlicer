# Changelog

## Unreleased

### VerSlicer on the web
- [hsu-lee.github.io/VerSlicer](https://hsu-lee.github.io/VerSlicer/): the same slicing engine in a browser page. No install, no account, no upload.
- The print is written as one sentence; press a blue word to change it. Weak spots of the model come with a one-press fix.
- All print, filament and printer settings, painting, cutting, plates, presets, multi-colour prints, layer preview, G-code and 3MF files, in Korean and English.

### Mac app
- The assistant's modes are now called **Explain** and **Change**. One review dialog shows every setting change before it is made, and you can leave out single changes.
- **Explain** never changes anything. If a request needs a change, the assistant says so and offers to switch to **Change**.
- Mirror and repair work on every part of a model and keep its painting.
- **Undo last AI change** only goes back to changes of this session and says once what happened.
- Weak spots: steep overhangs are now found on ordinary models. The old limits only caught extreme ones.
- Smart Print, MakerWorld import, print-by-request and failure diagnosis: many fixes for wrong advice, lost settings and stuck states.
- Network connections check certificates everywhere, and Bambu Lab device headers go only to Bambu Lab.
- Voice input follows the order of the languages in macOS.
- The VFA calibration test is back in the menu.
- 749 lost translations recovered.
- Printer profiles that could not slice or heated wrongly are fixed: re3D Gigabot 4 and Terabot 4 (no heating at all), Raise3D Pro3 (30 °C too cold), Prusa MK4S and CORE One L, Anker, Artillery Hornet and Lulzbot (temperature of the first filament for every job), Anycubic Kobra X, Kobra Max, Kobra Plus and Vyper, Dremel, Elegoo Centauri Carbon 2, FLSun QQ-S Pro, Folgertech, RH3D and Wanhao.
- Binary STL files with round sizes and empty normals are no longer refused as damaged.
- Slicing no longer crashes with a smooth timelapse when only one of several filaments is used (printers other than Bambu Lab).
- Slicing from the command line (`verslicer --slice`) no longer crashes for Bambu Lab printers.
- A project with more filaments than its printer has nozzles keeps all of them. Before, printers without a filament changer lost every filament after the first.

## 3.2.2

### Bambu Connect inside VerSlicer
- VerSlicer installs Bambu Connect for you and keeps it on the latest version (checked at launch, verified before install).
- The LAN-mode notice shown when you pick a cloud printer has **Don't show this again**.
- AI printer control now confirms each change from what the printer reports, and says so plainly when a cloud printer ignores it.

### AI assistant
- **Print for a purpose:** say what it is for ("a toy", "a bracket", "a vase", "a quick fit test", "a gift") and a reviewed set of settings is applied.
- **Weak spots:** "Will this print well?" highlights overhangs on the 3D view, selects the riskiest model, explains each problem and offers the fix.
- **Explain a setting:** right-click any setting → **Explain with AI**.
- **Camera watch:** asks the printer's own camera AI (spaghetti, first layer, nozzle clumping, air printing) to watch the print, with your permission.
- The assistant picks Question or Apply mode from your request; the selector shows when it switches.
- The review dialog shows the expected effect of a change (print time, strength, filament, surface, bed adhesion).

### Learning from your prints
- When a print finishes, VerSlicer asks how it came out. Reporting a problem (lifted first layer, warping, stringing, layer shift, rough walls) teaches Smart Print what to change for that printer. You can also just tell the assistant.
- **Smart Print → What VerSlicer learned…** shows the success rate and each learned adjustment with the reason; Smart Print reviews say "Learned from this printer: …".
- **Smart Print → Undo last AI change**.

### Fixes
- Sign-in, local MCP server, consent and notice bugs fixed.
- The remaining UI is translated into Korean; the app name is spelled VerSlicer everywhere.

## 3.2.1

### Printing to Bambu Lab printers
- New **Print with Bambu Connect** in the print button menu, and the default for Bambu printers. It hands the sliced plate to Bambu Connect, Bambu Lab's helper app, which is how printers with Authorization Control firmware accept jobs from slicers other than Bambu Studio — no Developer Mode needed. Choose **Print plate** to keep printing directly over LAN; the choice is remembered.
- Smart Print's one-click Print follows the same choice.
- The Device tab shows a short, dismissible note for cloud-connected Bambu printers, with an **Open Bambu Connect** button (or a link to download it).

### AI assistant
- Find-and-print now ends by telling you to press the Print button on screen. On a Bambu printer that button is **Print with Bambu Connect**, not Print plate.
- An expired ChatGPT sign-in ("invalid_grant") no longer leaves the panel looking connected with a raw error code; it asks you to connect again.
- Mode, model and **New chat** share one row, leaving more room for the conversation.
- On cloud-connected printers, AI printer control says the printer may ignore the command instead of claiming success.
- Request routing and MakerWorld search now rely on ChatGPT's intent and query instead of local keyword lists.
- macOS no longer asks for your login Keychain password after an update. The ChatGPT sign-in is kept in a file only your user can read; a sign-in saved by 3.2.0 moves there once, without a prompt.
- Free-plan ChatGPT accounts get a notice that the assistant needs ChatGPT Plus or Pro.
- A ChatGPT reply could run the same action twice (for example rotating twice); each action now runs once.
- Quitting from the Dock, menu or logout could end in a crash report from the Bambu network plugin (#5); VerSlicer now exits after saving without running the plugin's shutdown code.

### Printers
- Picking a printer that is connected through your Bambu Lab account (not LAN mode) shows how to turn on LAN Only mode and Developer Mode.

### Smart Print
- The docked panel focuses on the plate: readiness, workflow, insights. Account, assistant options, history and printer learning moved to **Preferences → Smart Print**, opened from the link at the bottom.

### Project
- The DMG opens a styled install window (drag VerSlicer to Applications, plus the Terminal fix for a blocked first launch).
- New .pkg installer next to the DMG; its screens show the Terminal fix as copyable text.
- CI: the dependency cache step no longer times out, and runs on main are not cancelled by the next push.

## 3.2.0

### Assistant
- The AI no longer sends jobs to the printer or creates geometry. AI Model Create and the hole/handle tool are removed; find-and-print stops after slicing and asks you to press **Print plate**.
- New, opt-in **printer control**: once you allow it, the AI can set nozzle, bed and chamber target temperature and print speed level on the connected printer, within the printer's limits. Toggle it in **Smart Print → Allow AI printer control**.
- ChatGPT is now the only assistant backend; the bundled Ollama runtime and model are gone, so the app is several GB smaller.
- New **printer_diagnostics** tool: ask "my print failed" and the assistant reads the printer's error code and HMS alerts, names the likely cause area, and suggests settings to check.
- A one-time notice explains what is sent to OpenAI before the assistant is used, and is not shown again once accepted.
- Every dangerous action (settings, preset switch, export, save, delete) goes through the review dialog. If no window can show it, nothing is applied.

### Security
- ChatGPT tokens are stored in the macOS Keychain, not a file.
- The local MCP server for external agents is off by default. When enabled, it uses a cryptographically random token in an owner-only file.

### Fixes
- No more crash on every Quit (Cmd+Q / Dock): the Bambu network plugin is shut down before macOS exits the app.
- Fixed crashes when a background task finished during quit, and when ChatGPT returned unexpected JSON.
- Korean particles such as "에서" are no longer left in MakerWorld search queries.
- Update checks now look at VerSlicer releases instead of OrcaSlicer's update server.
- No more attempt to start `ollama serve` after loading a model.

### Project
- Licensed under AGPL-3.0 throughout; see NOTICE.
- Headless tests run on GitHub Actions. Tagged releases build the DMG automatically.
