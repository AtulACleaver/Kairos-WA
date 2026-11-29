# Kairos workflow and build plan

## Message to Notion

```mermaid
flowchart TD
  A[User connects WhatsApp] --> B[Choose chats and tracking mode]
  B --> C[WhatsApp engine receives message]
  C --> D{Chat monitored and Kairos active?}
  D -- no --> E[Ignore or hold in pause buffer]
  D -- yes --> F[Deduplicate message]
  F --> G[Rules, corrections, and optional local Epsilon classify it]
  G --> H{Useful event?}
  H -- no --> I[Count as noise; do not store message]
  H -- yes --> J[Extract event details and identify contact/employee]
  J --> K{Document or invoice?}
  K -- ordinary event --> L[Queue local outbox job]
  K -- document --> M[Save attachment locally]
  M --> N{Invoice-like PDF?}
  N -- no --> L
  N -- yes --> O[Extract selectable PDF text locally]
  O --> P{Fields complete and sufficiently clear?}
  P -- no --> Q[Pause in Activity for user review]
  Q --> R{User action}
  R -- correct and file --> L
  R -- attach only --> L
  P -- yes --> L
  L --> S{Notion connected and destinations ready?}
  S -- no --> T[Keep in outbox; retry after setup]
  S -- yes --> U[Resolve mapped database and property IDs]
  U --> V[Create/update Notion record or timeline block]
  V --> W[Attach uploaded file when applicable]
  W --> X[Save Notion URL and undo data to Activity]
```

## Connection and data stores

```mermaid
flowchart LR
  subgraph Computer[User's computer]
    UI[Shared UI: Tauri/Rust shell or Electron shell]
    E[Node engine on 127.0.0.1:2790]
    WA[WhatsApp engine / local session]
    CFG[config.json: credentials, chats, mappings]
    ACT[activity.json and outbox.json]
    FILES[Local documents]
    UI <--> E
    WA --> E
    E <--> CFG
    E <--> ACT
    E --> FILES
  end
  B[Stateless HTTPS OAuth broker]
  N[Notion API]
  UI -->|open consent in browser| N
  N -->|authorization code| B
  B -->|short-lived redirect with token in URL fragment| E
  E -->|API calls with user's token| N
```

The OAuth broker exists only because a distributed desktop app cannot safely hold Notion's client
secret. It exchanges the code and stores no user data. The user token is currently stored in the
local Kairos config alongside the existing internal-token setup; encrypting local credentials is a
separate hardening task.

## Build 1: OAuth, token fallback, and database setup

1. Deploy `oauth-broker/` to a low-cost HTTPS Worker and configure the Notion integration callback
   and secrets. Put its URL in `package.json` for packaged releases. OAuth and internal integration
   token are both available connection methods.
2. After connecting, the user chooses either to map existing databases or create a fresh isolated
   Kairos test page. Every fresh page contains new Contacts, Employees, Products, Orders, and
   Invoices databases with the properties Kairos uses. The new set becomes active; previous
   Notion databases stay untouched and can be selected again in the mapper.
3. For mapping, the user chooses existing Contacts and Employees databases and maps their required
   title properties. Orders, Products, and Invoices are optional destinations.
4. Validate each selected property against the value type Kairos writes. Persist database/property
   IDs so renaming a display label does not silently change the mapping.
5. Events use only mapped properties. Unmapped event details remain in the contact timeline. Kairos
   does not change schemas automatically; the user can explicitly add a missing property beside a
   field in the mapper.

## Build 2: WhatsApp to Notion enrichment

1. Classify the message and extract structured event details (contact, event type, amounts, dates,
   item names, and message context) using the current rules and local classifier.
2. For an invoice-like PDF, read selectable text locally and propose invoice number, supplier,
   dates, subtotal, tax, and total.
3. Pause uncertain or incomplete extraction in Activity. The user can correct and approve the
   values or attach the original file without invoice fields.
4. File approved values only into mapped properties. Keep original file locally and attach it to an
   invoice row when an Invoices database is mapped; otherwise use the existing document timeline.
5. Record the Notion URL and undo entries in Activity; retry network failures through the outbox.

The current extraction slice handles text-based PDFs. Scanned PDFs and images do not receive OCR
yet; the review offers attach-only. OCR, broader document formats, and richer field extraction can
be added after the mapping and review loop is confirmed against real customer schemas.
