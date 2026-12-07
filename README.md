# Ai-Ignite · Relay Operations

Relay is an offline Windows workspace for purchasing, invoice review, and quality checks. It links orders, supplier quotes, invoices, payments, specifications, listings, packaging, and material stock so changes can be reviewed across workflows.

## Run Relay

1. Download [Relay Automation for Windows](outputs/Relay-Automation-Offline.exe?raw=true) and open the executable. Quit any older Relay instance from the Windows tray first.
2. In Chrome, open **Automation** and choose a local intake folder. Relay checks it about every 30 seconds while the tab is open.
3. Enable automatic saving if you want Relay to save clear new routine records. Financial records, specifications, revisions, and uncertain imports stay in review. Proposed supplier and material plans require sign-off.

Choose **Automation → Try an example** for a quick walkthrough. The eight individual workflow tools and **Business impact** are also available in the sidebar. The Windows app, PDF and photo recognition, and saved workspace all run locally. Open the same browser profile to access previously saved records.

## Build from source

Open PowerShell at the repository root on Windows. The build uses the Windows .NET Framework compiler and bundles the application and its vendor assets into one executable.

```powershell
.\build.ps1 -Destination "$PWD\build\Relay-Automation-Offline.exe"
```

- `Relay.cs` contains the Windows launcher and local file server.
- `dist/` contains the browser UI, business rules, import logic, automation, and offline vendor assets with their license notices.
- `tests/` contains local rule checks and browser regression tests.

## Test

With Node.js 20 or later, run `npm test` for the local rules and folder scanner checks. To also run the browser regressions on Windows, install the development dependency with `npm ci` and run `npm run test:browser`. The browser suite uses Chrome and checks the included executable. Set `RELAY_CHROME_PATH` if Chrome is installed outside the default location.
