# Knack Community Share

A public collection of Knack scripts you can copy into your own apps, Apps Script projects, or workflows.

Each script lives in its own folder with setup instructions and the source file(s). Pick what you need, follow that folder’s README, and adapt freely.

---

## Scripts

| Script | What it does |
|--------|----------------|
| [**Knack → Google Sheets Backup**](./knack-sheets-backup/) | Exports selected Knack objects into a dated Google Spreadsheet on a Shared Drive — with pagination, retries, and optional scheduling |

---

## How this repo is organized

```text
knack_community_share/
├── README.md                      ← you are here
└── knack-sheets-backup/
    ├── README.md                  ← setup guide
    └── backup.gs                  ← Apps Script source
```

Want to add another script? Create a new folder, drop in the source + a README with clear setup steps, and link it from the table above.

---

## Contributing

PRs that add clear setup docs, safer defaults, or new reusable utilities are welcome. Prefer one script (or tightly related set) per folder.

---

## License

Use and adapt freely in your own Knack / Google Workspace workflows. If you share improvements back, the next builder will thank you.
