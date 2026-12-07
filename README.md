# Ai-Ignite · Relay Operations

Relay is an offline Windows workspace for order extraction, supplier quote comparison, compatibility checks, invoice extraction, duplicate payment detection, listing audits, and packaging inspection. The Order desk connects those seven workflows to each saved order line.

## Run Relay

1. Download [Relay Automation for Windows](outputs/Relay-Automation-Offline.exe?raw=true) and open the executable. Quit any older Relay instance from the Windows tray first.
2. In Chrome, open **Automation** and choose a local intake folder. Relay checks it about every 30 seconds while the tab is open.
3. Enable automatic saving if you want Relay to save clear new routine records. Financial records, specifications, revisions, and uncertain imports stay in review. Proposed supplier plans require sign-off.

Choose **Order desk → Try a linked example** to review invoice balances, missing evidence, and open findings. Select **PO-6031**, then **Plan suppliers → Find allocation** to see how Relay compares one supplier with a split across several. The estimate includes quoted stock, minimum lots, validity dates, lead times, approved specifications, and freight.

The **Action queue** collects findings automatically. Assign an owner and deadline, record progress, and export the filtered queue. If the evidence changes after an action is closed, the action returns to the active queue with its history. Record decisions on the linked finding.

Start a **Shift handover** from the Action queue or Order desk. Link open work and leave notes for the incoming employee. The saved brief keeps the original next steps and shows when linked work has changed or cleared. The incoming employee can acknowledge receipt on the shared local workspace.

Use **Problem guides** to look up steps for payment, supplier, order, and quality issues. Open a guide from a finding, or search for a procedure and save team-specific steps and escalation instructions. Confirmed problems come from the review history in that workspace.

The Windows app, PDF and photo recognition, and saved workspace all run locally. Open the same browser profile to access previously saved records.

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
