# parklist (installer)

One command to install [parklist](https://github.com/nitesht2/parklist), one Inbox across every Claude Code chat:

```
npx parklist
```

It checks that Claude Code is installed, then runs:

```
claude plugin marketplace add nitesht2/parklist
claude plugin install parklist@parklist --scope user
```

Then open a new Claude Code chat and say "Remind me to renew the domain on Friday."

The plugin itself, its docs and its source are at https://github.com/nitesht2/parklist. MIT license.
