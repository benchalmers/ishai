# Configuration, Storage & Sessions

> Back to [Wiki Home](README.md)

## Hybrid `hconfig` Directory Layout

All state in `ishai` lives inside the active [`hconfig`](https://github.com/benchalmers/hconfig) scope (`$HCONFIG_DIR` / `$env:HCONFIG_DIR`, falling back to `~/.hconfig/.root/`, or overridden with `--config <dir>`) under the `.ishai/` logical namespace — there is no external database or hidden state elsewhere on the machine.

```text
$HCONFIG_DIR/ (e.g. ~/.hconfig/.root or ~/.hconfig/.root/work)
└── .ishai/
    ├── config.json                 # Hierarchical settings (inherits from parent hconfig scopes)
    ├── secrets.json                # User-level direct API keys (chmod 0600, inherits from parent scopes)
    └── state/                      # Append-only runtime state managed by @ishai/session
        ├── last-session.json       # Pointer to the most recently used { sessionId, subId }
        └── sessions/
            └── <sessionId>/
                ├── meta.json       # Session metadata, enabled skills, active head subId, creation timestamp
                ├── nodes.jsonl     # Append-only log of interaction nodes (subid, parentSubId, messages, tool calls, usage)
                ├── steer.jsonl     # Append-only steering queue written by `ishai steer`
                ├── steer.cursor    # Last consumed line/offset in steer.jsonl
                └── abort.signal    # Optional ephemeral signal file created by `ishai steer --abort`
```

### Credentials & Secrets

`ishai provider` supports two credential modes:

1. **Environment variable reference (preferred for shared configs)**: `"apiKey": "env:BIFROST_API_KEY"` — resolved at runtime without writing secrets to disk.
2. **Direct value**: Stored in the user-level `secrets.json` inside the `hconfig` directory with `0600` file permissions and excluded from git.

## Session & Branching Model (`sessionid` + `subid`)

### Why Fixed `sessionid` + Tree of `subid`s?

- **`sessionid` stays fixed** across branches of the same conversation to maximize provider prompt-cache hit rates (shared prefix caching).
- Every interaction point (user prompt + assistant turn + tool calls) produces a short immutable **`subid`** referencing its **`parentSubId`**.
- This forms a lightweight **DAG / tree** inside `nodes.jsonl`:

```mermaid
flowchart LR
    S0["subid: a1b2 (root)"] --> S1["subid: c3d4"]
    S1 --> S2["subid: e5f6 (main branch)"]
    S1 --> S3["subid: g7h8 (branched via --from c3d4)"]
```

### Default Session Semantics (Resume-by-Default)

- `ishai agent "next step"` **automatically resumes** the last used session at its current head `subid`.
- `ishai agent --new "start fresh"` creates a new `sessionid` and updates `last-session.json`.
- `ishai agent --session <id> "continue"` resumes the head of `<id>`.
- `ishai agent --from <subid> "try another approach"` reconstructs the message chain from root → `<subid>`, keeps the same `sessionid`, appends a new child node with `parentSubId: <subid>`, and advances the session head to the new branch.

### Durability

- Every step (user input, LLM response, tool invocation, tool result, steering injection) is appended to `nodes.jsonl` as it completes.
- If a process crashes or is killed mid-run, the prior completed steps remain intact and resumable without corrupting history.

## Mid-Call Steering (`ishai steer`)

Steering works without any background daemon or open network sockets:

1. While `ishai agent` is running on `<sessionId>`, the user runs `ishai steer [--session <id>] [--abort] "change direction"`.
2. `ishai steer` appends a timestamped entry `{ id, message, abort, timestamp }` to `state/sessions/<sessionId>/steer.jsonl` (and touches `abort.signal` if `--abort` is set).
3. The running `ishai agent` loop:
   - Watches `abort.signal` while an LLM stream is in flight; if triggered, aborts the active `AbortController`, clears the signal, and proceeds immediately to step consumption.
   - Checks `steer.jsonl` beyond `steer.cursor` before every LLM call and after every tool call.
   - Consumes pending steering entries, appends them to the conversation and `nodes.jsonl`, updates `steer.cursor`, and continues the agent loop.
