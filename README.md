# Ai-Ignite · Relay Operations

Relay is an offline Windows workspace for order extraction, supplier quote comparison, compatibility checks, invoice extraction, duplicate payment detection, listing audits, and packaging inspection. The Order desk connects those seven workflows to each saved order line.

## Run Relay

1. Download [Relay Automation for Windows](outputs/Relay-Automation-Offline.exe?raw=true) and open the executable. Quit any older Relay instance from the Windows tray first.
2. In Chrome, open **Automation** and choose a local intake folder. Relay checks it about every 30 seconds while the tab is open.
3. Enable automatic saving if you want Relay to save clear new routine records. Financial records, specifications, revisions, and uncertain imports stay in review. Proposed supplier plans require sign-off.

Start in **Overview → Needs attention** for payment risks, missing receipt evidence, recent invoice holds and approvals that need another look, delivery dates, and team follow-ups. Use **Search workspace** or **Ctrl+K** to jump to a page or find a saved invoice, order, supplier, or SKU.

Choose **Order desk → Try a linked example** to review invoice balances, missing evidence, and open findings. Select **PO-6031**, then **Plan suppliers → Find allocation** to see how Relay compares one supplier with a split across several. The estimate includes quoted stock, minimum lots, validity dates, lead times, approved specifications, and freight.

The **Action queue** collects findings automatically. Assign an owner and deadline, record progress, and export the filtered queue. If the evidence changes after an action is closed, the action returns to the active queue with its history. Record decisions on the linked finding.

Start a **Shift handover** from the Action queue or Order desk. Link open work and leave notes for the incoming employee. The saved brief keeps the original next steps and shows when linked work has changed or cleared. The incoming employee can acknowledge receipt on the shared local workspace.

Use **Problem guides** to look up steps for payment, supplier, order, and quality issues. Open a guide from a finding, or search for a procedure and save team-specific steps and escalation instructions. Confirmed problems come from the review history in that workspace.

The Windows app, PDF and photo recognition, and saved workspace all run locally. Open the same browser profile to access previously saved records.

## Try the approval checkpoint

1. Open **Invoice verification** and choose **Try a linked example**. Invoice IND-831 bills ten closures. Receipt GR-221 records eight accepted units.
2. Review the invoice, approved quote and receipt checks. Record a hold, then choose **Add sample follow-up receipt**. Relay reruns the checks and makes the verified invoice available for human approval.
3. Enter five units in the quantity simulator. Review the hypothetical effects on receiving, billing and order value. Saved records are unaffected by a simulation.

In working records, use **Order desk → Record delivery** or import a goods receipt through **Universal import**. Review and approve the current price from its quotation record. **Invoice verification** also supports an optional company amount threshold and a separate sign-off. Reviewer names and the decision history live in the local workspace.

If **Invoice verification** identifies a missing receipt for a matched order line, choose **Record delivery for** that item. Relay brings the order and supplier into the entry form and returns to the invoice after the receipt is saved. Import previews put changed amounts, quantities, and terms first and list equivalent text, date, and unit formats separately.

For invoices with multiple items, import CSV or XLSX with these headings. Repeat the supplier and invoice number on each row. State the original document subtotal, tax, and total once per invoice or repeat the same values. Line subtotals include any separately stated line freight and exclude tax.

```csv
Invoice Number,Supplier,Invoice Date,Currency,Subtotal,Tax,Invoice Total,Line Number,Purchase Order,SKU,Quantity,Line Subtotal,Quote Reference,Line Freight
LAT-104,Lattice Components,2026-12-09,INR,2205,0,2205,1,PO-9747,COL-40,8,1630,LAT-Q1,30
LAT-104,Lattice Components,2026-12-09,INR,,,,2,PO-9747,RNG-18,5,575,LAT-Q2,0
```

In the linked example, select **LAT-104** in **Invoice verification** to see one item matched and one awaiting goods acceptance. Open **Supplier evidence** for Lattice Components to see its approved delivery dates and recorded acceptance. In **Scenario planning**, run an allocation and choose **Test supplier disruption** to price the remaining plan using the same quantity and deadline.

## Read commitments with a local model

Relay can request structured commitment proposals from [Ollama](https://ollama.com/download/windows) running at `127.0.0.1:11434`. Provision [Qwen2.5 1.5B](https://ollama.com/library/qwen2.5:1.5b) once with `ollama pull qwen2.5:1.5b`, using the local model with cloud features disabled. The model is a separate download. Once provisioned, message extraction can run with internet access disconnected. The manual commitment form and all business checks work without the model.

Open **Commitments**, enter the message and its date, then review the proposals against the quoted evidence. Confirm dates and conditions before tracking a commitment. Relay stores the source text you choose to save and links later evidence by supplier and order reference. Confirm fulfillment with a supporting record and note.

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
